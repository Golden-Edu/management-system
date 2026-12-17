// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - SUPABASE EDGE FUNCTION ROUTER & DISPATCHER (V2.5 PRO)
 * File: supabase/functions/api/index.ts
 */

import { createPgDb } from "./core/pg-db.ts";
import {
  hashPassword,
  verifyPassword,
  burnDummyPasswordVerify,
  createJwtToken,
  verifyJwtToken,
  verifySessionFromDb,
  extractTokenFromRequest,
  getClientIp,
  checkLoginLockout,
  recordLoginFailure,
  resetLoginAttempts
} from "./core/auth.ts";
import {
  can,
  forbidden,
  getAllRolePolicies,
  saveRolePolicies,
  getEffectiveRolePolicy,
  isActionAllowedByPolicy
} from "./core/rbac.ts";
import { validateLedgerInput, normalizeObjectDigits } from "./core/validation.ts";
import { dispatchAuditLog, purgeOldAuditLogs } from "./core/logger.ts";

import * as UserHandlers from "./modules/users.ts";
import * as CoaHandlers from "./modules/coa.ts";
import * as LedgerHandlers from "./modules/ledger.ts";
import * as IncomeHandlers from "./modules/income.ts";
import * as PayrollHandlers from "./modules/payroll.ts";
import * as DirectoryHandlers from "./modules/directory.ts";
import * as SpmmsHandlers from "./modules/spmms.ts";
import * as CanteenPosHandlers from "./modules/canteen.ts";
import * as ReportHandlers from "./modules/reports.ts";
import * as SettingsHandlers from "./modules/settings.ts";
import * as JournalHandlers from "./modules/journal.ts";

const PUBLIC_ACTIONS = new Set(["checkLogin"]);

function buildCorsHeaders(request: Request): { headers: Record<string, string>; originAllowed: boolean } {
  const requestOrigin = request.headers.get("Origin") || "";
  const allowedOriginsEnv = Deno.env.get("ALLOWED_ORIGINS") || "";
  const allowedList = allowedOriginsEnv
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  let originAllowed = true;
  let allowOrigin = "";

  if (!requestOrigin) {
    allowOrigin = allowedList.length === 0 ? "*" : "";
  } else {
    const originLower = requestOrigin.toLowerCase();
    const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(originLower);
    if (isLocalhost || allowedList.length === 0 || allowedList.includes(originLower)) {
      allowOrigin = requestOrigin;
    } else {
      originAllowed = false;
    }
  }

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, token, authToken, role, apikey, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Vary": "Origin"
  };

  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }

  return { headers, originAllowed };
}

function safeJsonStringify(data: any): string {
  return JSON.stringify(data, (_key, val) => {
    if (typeof val === "bigint") {
      return val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)
        ? Number(val)
        : val.toString();
    }
    return val;
  });
}

function jsonResponse(data: any, status = 200, corsHeaders: Record<string, string> = {}): Response {
  return new Response(safeJsonStringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders
    }
  });
}

function scheduleMaintenancePurge(db: any) {
  const p = purgeOldAuditLogs(db, 180);
  if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime.waitUntil === "function") {
    EdgeRuntime.waitUntil(p);
  } else {
    p.catch(() => { });
  }
}

function isStrictAdmin(session: any): boolean {
  return String(session?.role || "").trim().toLowerCase() === "admin";
}

Deno.serve(async (request: Request) => {
  const { headers: corsHeaders, originAllowed } = buildCorsHeaders(request);

  if (!originAllowed) {
    return jsonResponse({ success: false, message: "Origin not allowed by CORS policy." }, 403, corsHeaders);
  }

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authSecret = Deno.env.get("AUTH_SECRET");
    if (!authSecret) {
      return jsonResponse({ success: false, message: "Server Configuration Error: AUTH_SECRET မသတ်မှတ်ရသေးပါ။" }, 500, corsHeaders);
    }

    const db = createPgDb();
    const url = new URL(request.url);

    let body: any = {};
    let action = "";

    if (request.method === "GET") {
      action = url.searchParams.get("action") || "";
      for (const [key, value] of url.searchParams.entries()) {
        body[key] = value;
      }
      if (!action) {
        let dbAlive = false;
        try {
          const ping = await db.prepare("SELECT 1 AS ok").first();
          dbAlive = Number(ping?.ok) === 1;
        } catch (_e) {
          dbAlive = false;
        }
        return jsonResponse({
          success: dbAlive,
          service: "Golden ERP Supabase API",
          status: dbAlive ? "healthy" : "degraded",
          db: dbAlive ? "connected" : "unreachable",
          version: "2.5-pro"
        }, dbAlive ? 200 : 503, corsHeaders);
      }
    } else {
      try {
        body = await request.json();
        if (typeof body.action === "object" && body.action !== null) {
          const innerAction = body.action.action || "";
          body = { ...body.action, ...body, action: innerAction };
        }
        action = typeof body.action === "string" ? body.action.trim() : "";
      } catch (_e) {
        body = {};
      }
    }

    if (!action) {
      action = url.searchParams.get("action") || "";
    }

    normalizeObjectDigits(body);

    if (request.method !== "GET") {
      const validation = validateLedgerInput(body);
      if (!validation.success) {
        return jsonResponse(validation, 400, corsHeaders);
      }
    }

    let userSession: any = null;
    if (!PUBLIC_ACTIONS.has(action)) {
      const tokenToVerify = extractTokenFromRequest(request, body);
      const jwtPayload = await verifyJwtToken(tokenToVerify, authSecret);
      if (!jwtPayload) {
        return jsonResponse(
          { success: false, message: "Session သက်တမ်း ကုန်ဆုံးသွားပါပြီ။ ကျေးဇူးပြု၍ ပြန်လည် Login ဝင်ရောက်ပါ။" },
          401,
          corsHeaders
        );
      }

      userSession = await verifySessionFromDb(db, jwtPayload);
      if (!userSession) {
        return jsonResponse(
          { success: false, message: "Session သက်တမ်း ကုန်ဆုံးသွားပါပြီ သို့မဟုတ် အကောင့် ပိတ်သိမ်းထားပါသည်။" },
          401,
          corsHeaders
        );
      }

      const policy = await getEffectiveRolePolicy(db, userSession.role);
      userSession.policy = policy;

      if (userSession.role && String(userSession.role).toLowerCase() !== "admin") {
        const policyCheck = isActionAllowedByPolicy(action, policy, body);
        if (!policyCheck.allowed) {
          return forbidden(corsHeaders, policyCheck.message || "ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ။");
        }
      }
    }

    let result: any = null;
    const expiryHours = parseInt(Deno.env.get("JWT_EXPIRY_HOURS") || "8", 10) || 8;
    const envObj = {
      RESEND_API_KEY: Deno.env.get("RESEND_API_KEY") || "",
      BACKUP_EMAIL: Deno.env.get("BACKUP_EMAIL") || "goldeneduprivateschool@gmail.com",
      RESEND_FROM_EMAIL: Deno.env.get("RESEND_FROM_EMAIL") || ""
    };

    switch (action) {
      // ==========================================================
      // 🔐 AUTHENTICATION
      // ==========================================================
      case "checkLogin": {
        const username = String(body.username || "").trim();
        const password = String(body.password || "").trim();
        const cleanUser = username.toLowerCase();
        const clientIp = getClientIp(request);

        const lockoutStatus = await checkLoginLockout(db, cleanUser, clientIp);
        if (lockoutStatus.locked) {
          dispatchAuditLog(db, username, "loginBlocked", body, `Locked out, ${lockoutStatus.remainingMinutes} min remaining`);
          return jsonResponse(
            { success: false, message: `ကြိုးစားမှု အကြိမ်များစွာ မှားယွင်းသဖြင့် ${lockoutStatus.remainingMinutes} မိနစ်အကြာတွင် ပြန်လည် ကြိုးစားပါ။` },
            429,
            corsHeaders
          );
        }

        let user: any = null;
        try {
          user = await db.prepare(
            "SELECT username, password_hash, role, name, is_active, token_version FROM users WHERE LOWER(username) = LOWER(?)"
          ).bind(username).first();
        } catch (colErr: any) {
          if (String(colErr?.message || "").includes("token_version")) {
            user = await db.prepare(
              "SELECT username, password_hash, role, name, is_active FROM users WHERE LOWER(username) = LOWER(?)"
            ).bind(username).first();
          } else {
            throw colErr;
          }
        }

        if (user) {
          if (Number(user.is_active) === 0) {
            dispatchAuditLog(db, username, "loginInactive", { username: user.username });
            return jsonResponse({ success: false, message: "ဤအကောင့်အား ပိတ်သိမ်းထားပါသည်။ Admin ထံ ဆက်သွယ်ပါ။" }, 403, corsHeaders);
          }

          const { ok, needsRehash } = await verifyPassword(password, user.password_hash);
          if (ok) {
            if (needsRehash) {
              try {
                const newHash = await hashPassword(password);
                const mustChange = password === "Golden@2026" ? 1 : 0;
                try {
                  await db.prepare(
                    "UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = NOW() WHERE username = ?"
                  ).bind(newHash, mustChange, user.username).run();
                } catch (_e2) {
                  await db.prepare(
                    "UPDATE users SET password_hash = ?, updated_at = NOW() WHERE username = ?"
                  ).bind(newHash, user.username).run();
                }
              } catch (_e) { }
            }
            await resetLoginAttempts(db, user.username.toLowerCase(), clientIp);
            dispatchAuditLog(db, user, "loginSuccess", { username: user.username, role: user.role });

            const token = await createJwtToken(
              {
                username: user.username,
                role: user.role,
                name: user.name || user.username,
                token_version: user.token_version ?? 1
              },
              authSecret,
              expiryHours
            );

            const effectivePolicy = await getEffectiveRolePolicy(db, user.role);

            return jsonResponse(
              {
                success: true,
                token,
                user: { username: user.username, role: user.role, name: user.name || user.username },
                policy: effectivePolicy
              },
              200,
              corsHeaders
            );
          }
        } else {
          await burnDummyPasswordVerify(password);
        }

        const gotLocked = await recordLoginFailure(db, cleanUser, clientIp);
        dispatchAuditLog(db, username, "loginFailed", { username }, gotLocked ? "Account Locked" : "Invalid Credentials");
        return jsonResponse({ success: false, message: "Username သို့မဟုတ် Password မှားယွင်းနေပါသည်။" }, 200, corsHeaders);
      }

      // ==========================================================
      // 🔑 USER & PASSWORD MANAGEMENT (ADMIN)
      // ==========================================================
      case "changeOwnPassword":
        result = await UserHandlers.changeOwnPassword(db, userSession, body);
        break;

      case "getUsersList":
        if (!can(userSession, "user_manage")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ User စာရင်း ကြည့်ရှုနိုင်ပါသည်။");
        result = await UserHandlers.getUsersList(db);
        break;

      case "adminResetUserPassword":
        if (!can(userSession, "user_manage")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Password Reset လုပ်နိုင်ပါသည်။");
        result = await UserHandlers.adminResetUserPassword(db, userSession, body);
        break;

      case "toggleUserActive":
        if (!can(userSession, "user_manage")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Account ပိတ်/ဖွင့် လုပ်နိုင်ပါသည်။");
        result = await UserHandlers.toggleUserActive(db, userSession, body);
        break;

      case "unlockUserAccount":
        if (!can(userSession, "user_manage")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Account Lock ဖြည်နိုင်ပါသည်။");
        result = await UserHandlers.unlockUserAccount(db, userSession, body);
        break;

      // ==========================================================
      // 🛡️ DYNAMIC ROLE PAGE PERMISSIONS
      // ==========================================================
      case "getAllRolePolicies":
        if (!can(userSession, "user_manage") && !can(userSession, "settings_write")) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Permission များ စီမံနိုင်ပါသည်။");
        }
        result = await getAllRolePolicies(db);
        break;

      case "saveRolePolicies":
        if (!can(userSession, "user_manage") && !can(userSession, "settings_write")) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Permission များ ပြင်ဆင်ခွင့် ရှိပါသည်။");
        }
        result = await saveRolePolicies(db, userSession, body);
        break;

      case "getMyRolePolicy":
      case "getEffectiveRolePolicy": {
        const isAdminOrMgr = can(userSession, "user_manage") || can(userSession, "settings_write");
        const targetRole = (isAdminOrMgr && body.role) ? body.role : (userSession?.role || "Viewer");
        result = {
          success: true,
          policy: await getEffectiveRolePolicy(db, targetRole)
        };
        break;
      }

      // ==========================================================
      // 🗂️ DYNAMIC CHART OF ACCOUNTS (COA V2.0)
      // ==========================================================
      case "getDbUsageStats":
      case "getD1UsageStats": {
        if (!can(userSession, "settings_write") && !can(userSession, "report_read")) {
          return forbidden(corsHeaders);
        }
        result = {
          success: true,
          data: await SettingsHandlers.getPgDatabaseUsage(db)
        };
        break;
      }

      case "getCOAAccounts":
      case "getCoaAccounts":
      case "getCoaAccountsList": {
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read") && !can(userSession, "report_read")) {
          return forbidden(corsHeaders);
        }
        const isListAlias = action === "getCoaAccountsList";
        if (isListAlias) {
          const st = String(body.status ?? "ALL").trim().toUpperCase();
          if (st !== "1" && st !== "0") {
            body.status = "ALL";
            body.includeInactive = true;
          }
        }
        result = await CoaHandlers.getCOAAccounts(db, body);
        if (isListAlias && result?.success && Array.isArray(result.data)) {
          const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
          const limit = Math.min(500, Math.max(1, parseInt(body.limit || 20, 10) || 20));
          result.totalRows = result.data.length;
          result.data = result.data.slice((page - 1) * limit, page * limit);
        }
        break;
      }

      case "saveCOAAccount":
      case "saveCoaAccount":
      case "createCOAAccount":
        if (!can(userSession, "coa_write")) {
          return forbidden(corsHeaders, "COA Account အသစ် ထည့်သွင်းခွင့် မရှိပါ (Admin / Finance / HR Only)။");
        }
        if (action === "saveCoaAccount" && Number(body.id) > 0) {
          result = await CoaHandlers.updateCOAAccount(db, userSession, body);
        } else {
          result = await CoaHandlers.createCOAAccount(db, userSession, body);
        }
        break;

      case "updateCOAAccount":
        if (!can(userSession, "coa_write")) {
          return forbidden(corsHeaders, "COA Account ပြင်ဆင်ခွင့် မရှိပါ (Admin / Finance / HR Only)။");
        }
        result = await CoaHandlers.updateCOAAccount(db, userSession, body);
        break;

      case "toggleCOAAccount":
      case "toggleCoaAccountStatus":
      case "deleteCOAAccount":
      case "deleteCoaAccount":
        if (!can(userSession, "coa_write")) {
          return forbidden(corsHeaders, "COA Account ဖျက်သိမ်း/ပိတ်သိမ်းခွင့် မရှိပါ (Admin / Finance / HR Only)။");
        }
        if (/^toggle/i.test(action)) body.mode = "toggle";
        result = await CoaHandlers.deleteCOAAccount(db, userSession, body);
        break;

      // ==========================================================
      // 📊 DASHBOARD
      // ==========================================================
      case "getDashboardData":
        if (!can(userSession, "ledger_read")) return forbidden(corsHeaders, "Finance Dashboard အား ကြည့်ရှုခွင့် မရှိပါ။");
        result = await ReportHandlers.getDashboardData(db, body);
        break;

      // ==========================================================
      // 🏦 MAIN BANK & CASH BOOKS
      // ==========================================================
      case "getBankCashData":
        if (!can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await LedgerHandlers.getBankCashData(db, body);
        break;
      case "saveBankCashEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Main Bank/Cash Book တွင် စာရင်းသွင်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.saveBankCashEntry(db, userSession, body);
        break;
      case "updateBankCashEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Main Bank/Cash Book တွင် စာရင်းပြင်ဆင်ခွင့် မရှိပါ။");
        result = await LedgerHandlers.updateBankCashEntry(db, userSession, body);
        break;
      case "deleteBankCashEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Main Bank/Cash Book မှ စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.deleteBankCashEntry(db, userSession, body);
        break;

      // ==========================================================
      // 🧾 MAIN INCOME BOOK (TUITION & FEES)
      // ==========================================================
      case "getIncomeData":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await IncomeHandlers.getIncomeData(db, body);
        break;
      case "saveIncomeEntry":
        if (!can(userSession, "ledger_write") && !can(userSession, "cashier_write")) return forbidden(corsHeaders);
        result = await IncomeHandlers.saveIncomeEntry(db, userSession, body);
        break;
      case "updateIncomeEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Income Book တွင် စာရင်းပြင်ဆင်ခွင့် မရှိပါ။");
        result = await IncomeHandlers.updateIncomeEntry(db, userSession, body);
        break;
      case "deleteIncomeEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Income Book မှ စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await IncomeHandlers.deleteIncomeEntry(db, userSession, body);
        break;

      // ==========================================================
      // 🏢 OFFICE, KITCHEN & HR PAYROLL EXPENSE BOOKS
      // ==========================================================
      case "getExpenseData": {
        const isPayrollBook = String(body.bookName || body.book || "").toLowerCase().includes("payroll");
        if (isPayrollBook && !can(userSession, "payroll_read")) return forbidden(corsHeaders, "HR Payroll စာရင်းအား ကြည့်ရှုခွင့် မရှိပါ။");
        if (!isPayrollBook && !can(userSession, "ledger_read")) return forbidden(corsHeaders, "Expense Book ကြည့်ရှုခွင့် မရှိပါ။");
        result = await LedgerHandlers.getExpenseData(db, body);
        break;
      }
      case "saveExpenseEntry": {
        const isPayrollBook = String(body.bookName || body.book || "").toLowerCase().includes("payroll");
        if (isPayrollBook && !can(userSession, "payroll_write")) return forbidden(corsHeaders, "HR Payroll စာအုပ်တွင် စာရင်းသွင်းခွင့် မရှိပါ။");
        if (!isPayrollBook && !can(userSession, "ledger_write")) return forbidden(corsHeaders, "Expense Book တွင် စာရင်းသွင်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.saveExpenseEntry(db, userSession, body);
        break;
      }
      case "updateExpenseEntry":
      case "updatePayrollEntry": {
        const isPayrollBook = String(body.bookName || body.book || "").toLowerCase().includes("payroll") || action === "updatePayrollEntry";
        if (isPayrollBook && !can(userSession, "payroll_write")) return forbidden(corsHeaders, "HR Payroll စာရင်း ပြင်ဆင်ခွင့် မရှိပါ။");
        if (!isPayrollBook && !can(userSession, "ledger_write")) return forbidden(corsHeaders, "Expense Book တွင် စာရင်းပြင်ဆင်ခွင့် မရှိပါ။");
        result = await LedgerHandlers.updateExpenseEntry(db, userSession, body);
        break;
      }
      case "deleteExpenseEntry":
      case "deletePayrollEntry": {
        const isPayrollBook = String(body.bookName || body.book || "").toLowerCase().includes("payroll") || action === "deletePayrollEntry";
        if (isPayrollBook && !can(userSession, "payroll_write")) return forbidden(corsHeaders, "HR Payroll စာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။");
        if (!isPayrollBook && !can(userSession, "ledger_write")) return forbidden(corsHeaders, "Expense Book မှ စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.deleteExpenseEntry(db, userSession, body);
        break;
      }

      // ==========================================================
      // 💵 CASHIER SUB-LEDGERS
      // ==========================================================
      case "getCashierData":
        if (!can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await LedgerHandlers.getCashierData(db, body);
        break;
      case "getTodayIncomeForCashier":
        if (!can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await LedgerHandlers.getTodayIncomeForCashier(db, body);
        break;
      case "saveCashierEntry":
        if (!can(userSession, "cashier_write")) return forbidden(corsHeaders, "Cashier စာအုပ်တွင် စာရင်းသွင်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.saveCashierEntry(db, userSession, body);
        break;
      case "updateCashierEntry":
        if (!can(userSession, "cashier_write")) return forbidden(corsHeaders, "Cashier စာအုပ်တွင် စာရင်းပြင်ဆင်ခွင့် မရှိပါ။");
        result = await LedgerHandlers.updateCashierEntry(db, userSession, body);
        break;
      case "deleteCashierEntry":
      case "deleteLedgerEntry":
        if (!can(userSession, "cashier_write")) return forbidden(corsHeaders, "Cashier စာအုပ်မှ စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await LedgerHandlers.deleteCashierEntry(db, userSession, body);
        break;

      // ==========================================================
      // 🎒 SPMMS 3-LEDGERS SYSTEM
      // ==========================================================
      case "getStudentMoneyData":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.getStudentMoneyData(db, body);
        break;
      case "getStudentMoneySummary":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read") && !can(userSession, "student_read") && !can(userSession, "pos_read")) {
          return forbidden(corsHeaders);
        }
        result = await SpmmsHandlers.getStudentMoneySummary(db, body);
        break;
      case "getStudentWalletBalance":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read") && !can(userSession, "student_read") && !can(userSession, "pos_read")) {
          return forbidden(corsHeaders);
        }
        result = await SpmmsHandlers.getStudentWalletBalance(db, body);
        break;
      case "saveStudentMoneyEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Student Money ပင်မစာအုပ်တွင် စာရင်းသွင်းခွင့် မရှိပါ။");
        result = await SpmmsHandlers.saveStudentMoneyEntry(db, userSession, body);
        break;
      case "deleteStudentMoneyEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Student Money ပင်မစာအုပ်မှ စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await SpmmsHandlers.deleteStudentMoneyEntry(db, userSession, body);
        break;

      case "getCanteenBookData":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.getCanteenBookData(db, body);
        break;
      case "saveCanteenBookEntry":
        if (!can(userSession, "ledger_write") && !can(userSession, "cashier_write")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.saveCanteenBookEntry(db, userSession, body);
        break;
      case "deleteCanteenBookEntry":
        if (!can(userSession, "ledger_write")) return forbidden(corsHeaders, "Canteen စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await SpmmsHandlers.deleteCanteenBookEntry(db, userSession, body);
        break;

      case "getPmCashierBookData":
        if (!can(userSession, "ledger_read") && !can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.getPmCashierBookData(db, body, userSession);
        break;
      case "savePmCashierBookEntry":
        if (!can(userSession, "ledger_write") && !can(userSession, "cashier_write")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.savePmCashierBookEntry(db, userSession, body);
        break;
      case "deletePmCashierBookEntry":
        if (!can(userSession, "ledger_write") && !can(userSession, "cashier_write")) return forbidden(corsHeaders, "Pm Cashier စာရင်းဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await SpmmsHandlers.deletePmCashierBookEntry(db, userSession, body);
        break;

      case "getSpmmsReconciliation":
        if (!can(userSession, "report_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await SpmmsHandlers.getSpmmsReconciliation(db, body);
        break;

      // ==========================================================
      // 🍔 CANTEEN POS & INVENTORY SYSTEM (SECURED RBAC)
      // ==========================================================
      case "getPosCashBookData":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosCashBookData(db, userSession, body);
        break;
      case "savePosCashBookEntry":
        if (!can(userSession, "pos_write") && !can(userSession, "pos_admin")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.savePosCashBookEntry(db, userSession, body);
        break;
      case "deletePosCashBookEntry":
        if (!can(userSession, "pos_admin")) return forbidden(corsHeaders, "Only Admin can delete POS Cash Book entries.");
        result = await CanteenPosHandlers.deletePosCashBookEntry(db, userSession, body);
        break;

      case "getPosItems":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosItems(db, body);
        break;
      case "savePosItem":
        if (!can(userSession, "pos_admin")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ ပစ္စည်းအသစ် ထည့်သွင်းခွင့် ရှိပါသည်။");
        result = await CanteenPosHandlers.savePosItem(db, userSession, body);
        break;
      case "savePosPurchase":
        if (!can(userSession, "pos_purchase") && !can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "အဝယ်စာရင်း သွင်းယူခွင့် မရှိပါ။");
        }
        result = await CanteenPosHandlers.savePosPurchase(db, userSession, body);
        break;
      case "updatePosPurchase":
        if (!can(userSession, "pos_admin")) return forbidden(corsHeaders, "အဝယ်စာရင်း ပြင်ဆင်ခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.updatePosPurchase(db, userSession, body);
        break;
      case "deletePosPurchase":
        if (!can(userSession, "pos_admin")) return forbidden(corsHeaders, "အဝယ်စာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.deletePosPurchase(db, userSession, body);
        break;

      case "lookupStudentForPos":
        if (!can(userSession, "pos_read") && !can(userSession, "cashier_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.lookupStudentForPos(db, body);
        break;
      case "checkoutPosSale":
        if (!can(userSession, "pos_sell") && !can(userSession, "pos_write") && !can(userSession, "cashier_write")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.checkoutPosSale(db, userSession, body);
        break;
      case "syncOfflinePosOrders":
        if (!can(userSession, "pos_sell") && !can(userSession, "pos_write") && !can(userSession, "cashier_write")) {
          return forbidden(corsHeaders, "အော့ဖ်လိုင်းအရောင်းများ Sync လုပ်ပိုင်ခွင့် မရှိပါ။");
        }
        result = await CanteenPosHandlers.syncOfflinePosOrders(db, userSession, body);
        break;

      case "getCanteenDailySummary":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getCanteenDailySummary(db, body);
        break;
      case "saveCanteenSettlement":
        if (!can(userSession, "canteen_settle") && !can(userSession, "pos_admin")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.saveCanteenSettlement(db, userSession, body);
        break;
      case "getCanteenSettlements":
        if (!can(userSession, "canteen_settle") && !can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getCanteenSettlements(db, body);
        break;
      case "getPosSuppliers":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosSuppliers(db);
        break;
      case "savePosSupplier":
        if (!can(userSession, "pos_purchase") && !can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "ကုန်သည်အသစ် ထည့်သွင်းခွင့် မရှိပါ။");
        }
        result = await CanteenPosHandlers.savePosSupplier(db, userSession, body);
        break;
      case "getCanteenDashboardMetrics":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getCanteenDashboardMetrics(db, body);
        break;
      case "getPosPurchasesHistory":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosPurchasesHistory(db, body);
        break;
      case "getPosStockInventory":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosStockInventory(db, body);
        break;
      case "getPosSalesOrdersHistory":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosSalesOrdersHistory(db, body);
        break;
      case "updatePosItemQuick":
        if (!can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "ပစ္စည်းလက်ကျန် Stock အား တိုက်ရိုက် ပြင်ဆင်ခွင့် မရှိပါ။ (Admin Only)");
        }
        result = await CanteenPosHandlers.updatePosItemQuick(db, userSession, body);
        break;
      case "getPosStudentsSnapshot":
        if (!can(userSession, "pos_read") && !can(userSession, "student_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosStudentsSnapshot(db);
        break;

      case "getPosWasteHistory":
        if (!can(userSession, "pos_waste_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders, "အပျက်စာရင်း ကြည့်ရှုခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.getPosWasteHistory(db, body);
        break;
      case "savePosWasteEntry":
        if (!can(userSession, "pos_waste_write") && !can(userSession, "pos_admin")) return forbidden(corsHeaders, "အပျက်စာရင်း သွင်းယူခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.savePosWasteEntry(db, userSession, body);
        break;
      case "deletePosWasteEntry":
        if (!can(userSession, "pos_waste_admin") && !can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "အပျက်စာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။ (Admin Only)");
        }
        result = await CanteenPosHandlers.deletePosWasteEntry(db, userSession, body);
        break;

      case "getPosSurplusHistory":
        if (!can(userSession, "pos_surplus_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders, "အပိုစာရင်း ကြည့်ရှုခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.getPosSurplusHistory(db, body);
        break;
      case "savePosSurplusEntry":
        if (!can(userSession, "pos_surplus_write") && !can(userSession, "pos_admin")) return forbidden(corsHeaders, "အပိုစာရင်း သွင်းယူခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.savePosSurplusEntry(db, userSession, body);
        break;
      case "deletePosSurplusEntry":
        if (!can(userSession, "pos_surplus_admin") && !can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "အပိုစာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။ (Admin Only)");
        }
        result = await CanteenPosHandlers.deletePosSurplusEntry(db, userSession, body);
        break;

      case "getPosSettings":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getPosSettings(db);
        break;
      case "updatePosSettings":
        if (!can(userSession, "pos_settings_write") && !can(userSession, "pos_admin")) {
          return forbidden(corsHeaders, "POS စနစ်ဆက်တင် ပြင်ဆင်ခွင့် မရှိပါ။ (Admin Only)");
        }
        result = await CanteenPosHandlers.updatePosSettings(db, userSession, body);
        break;

      case "closeCanteenDay":
        if (!can(userSession, "pos_close") && !can(userSession, "pos_admin")) return forbidden(corsHeaders, "ကန်တင်းဆိုင်ပိတ်သိမ်းခွင့် မရှိပါ။");
        result = await CanteenPosHandlers.closeCanteenDay(db, userSession, body);
        break;
      case "getCanteenClosureStatus":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getCanteenClosureStatus(db, body);
        break;
      case "getUnclosedCanteenDates":
        if (!can(userSession, "pos_read") && !can(userSession, "ledger_read")) return forbidden(corsHeaders);
        result = await CanteenPosHandlers.getUnclosedCanteenDates(db, body);
        break;

      // ==========================================================
      // 🎓 MASTER DIRECTORIES (STUDENT, UNIFORM, PROMOTION)
      // ==========================================================
      case "getStudentData":
      case "lookupStudentById":
        if (!can(userSession, "student_read")) return forbidden(corsHeaders);
        result = action === "lookupStudentById"
          ? await DirectoryHandlers.lookupStudentById(db, body)
          : await DirectoryHandlers.getStudentData(db, body);
        break;
      case "saveStudentEntry":
        if (!can(userSession, "student_write")) return forbidden(corsHeaders, "ကျောင်းသားစာရင်း သွင်းယူခွင့် မရှိပါ။");
        result = await DirectoryHandlers.saveStudentEntry(db, userSession, body);
        break;
      case "updateStudentEntry":
        if (!can(userSession, "student_write")) return forbidden(corsHeaders, "ကျောင်းသားစာရင်း ပြင်ဆင်ခွင့် မရှိပါ။");
        result = await DirectoryHandlers.updateStudentEntry(db, userSession, body);
        break;
      case "deleteStudentEntry":
        if (!can(userSession, "student_write")) return forbidden(corsHeaders, "ကျောင်းသားစာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await DirectoryHandlers.deleteStudentEntry(db, userSession, body);
        break;

      case "getUniformData":
        if (!can(userSession, "uniform_read")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.getUniformData(db, body);
        break;
      case "saveUniformEntry":
        if (!can(userSession, "uniform_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.saveUniformEntry(db, userSession, body);
        break;
      case "updateUniformEntry":
        if (!can(userSession, "uniform_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.updateUniformEntry(db, userSession, body);
        break;
      case "deleteUniformEntry":
        if (!can(userSession, "uniform_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.deleteUniformEntry(db, userSession, body);
        break;

      case "getPromotionData":
        if (!can(userSession, "promo_read")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.getPromotionData(db, body);
        break;
      case "savePromotionEntry":
        if (!can(userSession, "promo_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.savePromotionEntry(db, userSession, body);
        break;
      case "updatePromotionEntry":
        if (!can(userSession, "promo_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.updatePromotionEntry(db, userSession, body);
        break;
      case "deletePromotionEntry":
        if (!can(userSession, "promo_write")) return forbidden(corsHeaders);
        result = await DirectoryHandlers.deletePromotionEntry(db, userSession, body);
        break;

      // ==========================================================
      // 👥 HR & STAFF PAYROLL
      // ==========================================================
      case "getStaffData":
        if (!can(userSession, "staff_read")) return forbidden(corsHeaders, "Staff စာရင်း ကြည့်ရှုခွင့် မရှိပါ။");
        result = await PayrollHandlers.getStaffData(db, body, userSession);
        break;
      case "saveStaffEntry":
        if (!can(userSession, "staff_write")) return forbidden(corsHeaders, "Staff စာရင်း သွင်းယူခွင့် မရှိပါ။");
        result = await PayrollHandlers.saveStaffEntry(db, userSession, body);
        break;
      case "updateStaffEntry":
        if (!can(userSession, "staff_write")) return forbidden(corsHeaders, "Staff စာရင်း ပြင်ဆင်ခွင့် မရှိပါ။");
        result = await PayrollHandlers.updateStaffEntry(db, userSession, body);
        break;
      case "deleteStaffEntry":
        if (!can(userSession, "staff_write")) return forbidden(corsHeaders, "Staff စာရင်း ဖျက်သိမ်းခွင့် မရှိပါ။");
        result = await PayrollHandlers.deleteStaffEntry(db, userSession, body);
        break;
      case "saveHrPayrollForm":
        if (!can(userSession, "payroll_write")) return forbidden(corsHeaders, "HR Payroll စာရင်း သွင်းယူခွင့် မရှိပါ။");
        result = await PayrollHandlers.saveHrPayrollForm(db, userSession, body);
        break;
      case "getPayrollSettings":
        if (!can(userSession, "staff_read") && !can(userSession, "grade_matrix")) {
          return forbidden(corsHeaders, "Salary Grade Matrix ကြည့်ရှုခွင့် မရှိပါ။");
        }
        result = await PayrollHandlers.getPayrollSettings(db, body);
        break;
      case "updatePayrollSettings":
        if (!can(userSession, "grade_matrix") && !can(userSession, "settings_write")) return forbidden(corsHeaders, "Salary Grade Matrix ပြင်ဆင်ခွင့် မရှိပါ။");
        result = await PayrollHandlers.updatePayrollSettings(db, userSession, body);
        break;

      // ==========================================================
      // 📈 FINANCIAL & DEMOGRAPHIC REPORTS + DOUBLE-ENTRY TRIAL BALANCE
      // ==========================================================
      case "getHrSalaryReportData":
        if (!can(userSession, "payroll_read")) return forbidden(corsHeaders, "HR Salary Report ကြည့်ရှုခွင့် မရှိပါ။");
        result = await ReportHandlers.getHrSalaryReportData(db, body);
        break;
      case "getFundReportData":
        if (!can(userSession, "payroll_read")) return forbidden(corsHeaders, "Staff Fund Report ကြည့်ရှုခွင့် မရှိပါ။");
        result = await ReportHandlers.getFundReportData(db, body);
        break;
      case "getFinancialReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getFinancialReportData(db, body);
        break;
      case "getIncomeReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getIncomeReportData(db, body);
        break;
      case "getExpenseReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getExpenseReportData(db, body);
        break;
      case "getCashFlowReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getCashFlowReportData(db, body);
        break;
      case "getTrialBalanceData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await JournalHandlers.getTrialBalanceData(db, body);
        break;
      case "syncJournalEntries":
        if (!can(userSession, "settings_write") && !isStrictAdmin(userSession)) {
          return forbidden(corsHeaders);
        }
        result = await JournalHandlers.syncJournalFromMainBooks(db, body.fy);
        break;
      case "getIncomeDetailReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getIncomeDetailReportData(db, body);
        break;
      case "getMonthlyIncomeReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getMonthlyIncomeReportData(db, body);
        break;
      case "getStudentReportDetails":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getStudentReportDetails(db, body);
        break;
      case "getIncomeStudentReportData":
        if (!can(userSession, "report_read")) return forbidden(corsHeaders);
        result = await ReportHandlers.getIncomeStudentReportData(db, body);
        break;

      // ==========================================================
      // ⚙️ SYSTEM SETTINGS, BACKUP, CSV IMPORT, SAFE PURGE & RECALCULATION
      // ==========================================================
      case "getSettingsData":
        if (!can(userSession, "settings_write") && !can(userSession, "report_read")) {
          return forbidden(corsHeaders, "System Settings အား ကြည့်ရှုခွင့် မရှိပါ။");
        }
        result = await SettingsHandlers.getSettingsData(db, body);
        break;

      case "exportBackupPackage":
        if (!can(userSession, "backup_dispatch")) return forbidden(corsHeaders);
        result = await SettingsHandlers.exportBackupPackage(db, body, userSession);
        break;

      case "runDailyMidnightBackup":
        if (!can(userSession, "backup_dispatch") && !isStrictAdmin(userSession)) {
          return forbidden(corsHeaders);
        }
        result = await SettingsHandlers.runDailyMidnightBackup(db, body, envObj);
        scheduleMaintenancePurge(db);
        break;

      case "exportBookDataByFy":
      case "exportGroupDataByFy":
        if (!can(userSession, "backup_dispatch")) return forbidden(corsHeaders);
        result = await SettingsHandlers.exportGroupDataByFy(db, body, userSession);
        break;

      case "sendPackageEmail":
      case "sendEmailBackupByFy":
      case "sendGroupEmailBackupByFy":
        if (!can(userSession, "backup_dispatch")) return forbidden(corsHeaders);
        result = await SettingsHandlers.sendGroupEmailBackupByFy(db, userSession, body, envObj);
        break;

      case "recalculateAllBalances":
      case "recalculateLedgerBalances":
        if (!can(userSession, "settings_write")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Recalculate လုပ်ပိုင်ခွင့် ရှိပါသည်။");
        result = await SettingsHandlers.recalculateBalances(db, { ...body, action });
        scheduleMaintenancePurge(db);
        break;

      case "importBatchLedgerData":
        if (!can(userSession, "settings_write")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Batch Import လုပ်ပိုင်ခွင့် ရှိပါသည်။");
        result = await SettingsHandlers.importBatchLedgerData(db, userSession, body);
        break;

      case "exportFullSystemBackup":
        if (!can(userSession, "backup_dispatch")) return forbidden(corsHeaders);
        result = await SettingsHandlers.exportFullSystemBackup(db, body, userSession);
        break;

      case "restoreSystemBackup":
        if (!can(userSession, "settings_write")) return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Restore ပြုလုပ်နိုင်ပါသည်။");
        result = await SettingsHandlers.restoreSystemBackup(db, userSession, body);
        break;

      // 🔒 STRICT ADMIN-ONLY: ALL-SYSTEM CSV IMPORT & MANDATORY BACKUP-BEFORE-DELETE
      case "getDataManagementSpecs":
        if (!isStrictAdmin(userSession)) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Data Import & Delete စနစ်ကို ကြည့်ရှုခွင့် ရှိပါသည်။");
        }
        result = await SettingsHandlers.getDataManagementSpecs(db, userSession);
        break;

      case "importTableCsvBatch":
        if (!isStrictAdmin(userSession)) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ CSV Data Import ပြုလုပ်ခွင့် ရှိပါသည်။");
        }
        result = await SettingsHandlers.importTableCsvBatch(db, userSession, body);
        break;

      case "exportTableSnapshotForPurge":
        if (!isStrictAdmin(userSession)) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Pre-Delete Backup ထုတ်ယူခွင့် ရှိပါသည်။");
        }
        result = await SettingsHandlers.exportTableSnapshotForPurge(db, userSession, body);
        break;

      case "purgeTableData":
        if (!isStrictAdmin(userSession)) {
          return forbidden(corsHeaders, "Admin တစ်ဦးတည်းသာ Table Data ဖျက်သိမ်းခွင့် ရှိပါသည်။");
        }
        result = await SettingsHandlers.purgeTableData(db, userSession, body);
        scheduleMaintenancePurge(db);
        break;

      default:
        return jsonResponse({ success: false, message: `Action '${action}' မဟုတ်ပါ သို့မဟုတ် မပံ့ပိုးသေးပါ။` }, 200, corsHeaders);
    }

    const isMutatingAction = /^(save|create|update|delete|purge|toggle|export|send|recalculate|close|sync|checkout|change|adminReset|unlock|import|restore)/i.test(action);
    if (isMutatingAction && result && result.success !== false && userSession) {
      const recordId =
        result?.invoiceNo || result?.purchaseNo || result?.wasteNo ||
        result?.surplusNo || result?.settlementNo || result?.accountCode ||
        body.uniqueId || body.uniqueid || body.id || body.username || body.tableKey || null;
      dispatchAuditLog(db, userSession, action, body, recordId);
    }

    return jsonResponse(result || { success: true }, 200, corsHeaders);
  } catch (err: any) {
    console.error("Edge Function Execution Catch:", err);
    const isDev = Deno.env.get("ENVIRONMENT") === "development" || Deno.env.get("ENVIRONMENT") === "dev";
    const errorMessage = isDev
      ? `Server Error: ${err.message}`
      : "Server အတွင်း အမှားအယွင်း ဖြစ်ပေါ်နေပါသည်။";

    return jsonResponse({ success: false, message: errorMessage }, 500, corsHeaders);
  }
});
