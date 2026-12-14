// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - STANDALONE NON-BLOCKING AUDIT LOGGER & PII REDACTOR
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
  "excelbase64",
  "excel_base64"
]);

export function sanitizeDetailsForAudit(obj: any): any {
  if (!obj || typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeDetailsForAudit(item));
  }

  const clean: Record<string, any> = { ...obj };
  for (const key of Object.keys(clean)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_KEYS.has(lowerKey) || Array.from(SENSITIVE_KEYS).some((k) => lowerKey.includes(k))) {
      clean[key] = "***";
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
    return payload.uniqueId ||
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
        ? JSON.stringify(safeDetails)
        : String(safeDetails || "{}");
    } catch (jsonErr) {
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
  try {
    const days = Math.abs(parseInt(String(retentionDays), 10) || 180);
    await db.prepare(`
      DELETE FROM audit_logs
      WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')
    `).bind(days).run();
  } catch (err: any) {
    console.warn("[AuditLog Purge Warning]:", err.message);
  }
}
