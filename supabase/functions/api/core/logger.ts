// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - STANDALONE NON-BLOCKING AUDIT LOGGER & PII REDACTOR (V2.4 PRO)
 * File: supabase/functions/api/core/logger.ts
 */

const SENSITIVE_KEYS = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "password_hash",
  "token",
  "authtoken",
  "authsecret",
  "secret",
  "apikey",
  "authorization",
  "excelbase64",
  "excel_base64"
]);

export function sanitizeDetailsForAudit(obj: any): any {
  if (!obj || typeof obj !== "object") {
    return typeof obj === "bigint" ? obj.toString() : obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeDetailsForAudit(item));
  }

  const clean: Record<string, any> = { ...obj };
  for (const key of Object.keys(clean)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_KEYS.has(lowerKey) || Array.from(SENSITIVE_KEYS).some((k) => lowerKey.includes(k))) {
      clean[key] = "***";
    } else if (typeof clean[key] === "bigint") {
      clean[key] = clean[key].toString();
    } else if (typeof clean[key] === "object" && clean[key] !== null) {
      clean[key] = sanitizeDetailsForAudit(clean[key]);
    }
  }

  return clean;
}

export function extractRecordId(payload: any, explicitId: any = null): string | null {
  if (explicitId !== null && explicitId !== undefined && String(explicitId).trim() !== "") {
    return String(explicitId).trim();
  }

  if (payload && typeof payload === "object") {
    const raw = payload.uniqueId ||
      payload.uniqueid ||
      payload.invoiceNo ||
      payload.purchaseNo ||
      payload.wasteNo ||
      payload.surplusNo ||
      payload.settlementNo ||
      payload.voucherNo ||
      payload.vrNo ||
      payload.account_code ||
      payload.accountCode ||
      payload.username ||
      (payload.id ? String(payload.id) : null);
    return raw !== null && raw !== undefined ? String(raw) : null;
  }

  return null;
}

export async function writeAuditLog(db: any, sessionOrUser: any, actionType: string, moduleOrPayload: any = {}, recordIdInput: any = null) {
  if (!db || typeof db.prepare !== "function") return;

  try {
    let username = "System";
    let role = "User";

    if (typeof sessionOrUser === "string") {
      username = sessionOrUser;
    } else if (sessionOrUser && typeof sessionOrUser === "object") {
      username = sessionOrUser.username || sessionOrUser.name || "System";
      role = sessionOrUser.role || "User";
    }

    const recordId = extractRecordId(moduleOrPayload, recordIdInput);
    const safeDetails = sanitizeDetailsForAudit(moduleOrPayload);

    let detailsJson = "{}";
    try {
      detailsJson = (typeof safeDetails === "object" && safeDetails !== null)
        ? JSON.stringify(safeDetails, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
        : String(safeDetails || "{}");
    } catch (_jsonErr) {
      detailsJson = "{}";
    }

    if (detailsJson.length > 2000) {
      detailsJson = detailsJson.slice(0, 2000) + "...[TRUNCATED]";
    }

    await db.prepare(`
      INSERT INTO audit_logs (username, role, action, record_id, detail, created_at)
      VALUES (?, ?, ?, ?, ?, NOW())
    `).bind(
      username,
      role,
      actionType || "UNKNOWN_ACTION",
      recordId,
      detailsJson
    ).run();
  } catch (err: any) {
    console.warn("[AuditLog Fail-Safe Warning]:", err.message);
  }
}

export function dispatchAuditLog(db: any, sessionOrUser: any, actionType: string, moduleOrPayload: any = {}, recordIdInput: any = null) {
  const logPromise = writeAuditLog(db, sessionOrUser, actionType, moduleOrPayload, recordIdInput);
  if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime.waitUntil === "function") {
    EdgeRuntime.waitUntil(logPromise);
  } else {
    logPromise.catch((e) => console.warn("[AuditLog Async Error]:", e.message));
  }
}

export async function purgeOldAuditLogs(db: any, retentionDays = 180) {
  if (!db || typeof db.prepare !== "function") return;
  const days = Math.max(30, Math.abs(parseInt(String(retentionDays), 10) || 180));
  try {
    await db.prepare(`SELECT public.fn_cleanup_security_logs(?::int)`).bind(days).first();
  } catch (_fnErr: any) {
    try {
      await db.prepare(`
        DELETE FROM audit_logs
        WHERE created_at < NOW() - (?::int * INTERVAL '1 day')
      `).bind(days).run();
      await db.prepare(`
        DELETE FROM login_attempts
        WHERE last_attempt_at < NOW() - INTERVAL '7 days'
      `).run();
    } catch (err: any) {
      console.warn("[AuditLog Purge Warning]:", err.message);
    }
  }
}
```

---

#### ၃။ `supabase/functions/api/index.ts`
*(Global `safeJsonStringify` BigInt Replacer နှင့် `sendPackageEmail` route alias ထည့်သွင်းထားပါသည်)*

`index.ts` ထဲမှာ အောက်ပါအပိုင်း ၂ နေရာကို ပြင်ဆင်ပါ (သို့မဟုတ် အပြည့်အစုံ အစားထိုးနိုင်ရန် အောက်မှာ ပြပေးထားပါတယ်):
1. **`jsonResponse` function** (Lines 78-86):
```ts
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
