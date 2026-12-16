// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - USER & ACCESS MANAGEMENT MODULE (V2.3 HARDENED)
 * File: supabase/functions/api/modules/users.ts
 */

import { hashPassword, verifyPassword, resetLoginAttempts } from "../core/auth.ts";

function parseUtcMs(raw: any): number {
  if (!raw) return NaN;
  const s = String(raw).trim();
  if (s.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(s)) {
    return Date.parse(s);
  }
  return Date.parse(s.replace(" ", "T") + "Z");
}

function isMissingHardeningCol(err: any): boolean {
  const msg = String(err?.message || "");
  return msg.includes("token_version") || msg.includes("must_change_password");
}

export async function changeOwnPassword(db: any, userSession: any, body: any = {}) {
  try {
    const username = String(userSession?.username || "").trim();
    const currentPassword = String(body.currentPassword || "").trim();
    const newPassword = String(body.newPassword || "").trim();

    if (!username) {
      return { success: false, message: "အသုံးပြုသူ စစ်မှန်ကြောင်း အတည်မပြုနိုင်ပါ။" };
    }
    if (!currentPassword || !newPassword) {
      return { success: false, message: "လက်ရှိ Password နှင့် Password အသစ် နှစ်ခုလုံး ဖြည့်သွင်းပါ။" };
    }
    if (newPassword.length < 6) {
      return { success: false, message: "Password အသစ်သည် အနည်းဆုံး ၆ လုံး ရှိရပါမည်။" };
    }
    if (newPassword.length > 100) {
      return { success: false, message: "Password သည် စာလုံး ၁၀၀ ထက် မကျော်လွန်ရပါ။" };
    }
    if (newPassword === "Golden@2026") {
      return { success: false, message: "Default Password (Golden@2026) ကို ပြန်လည်အသုံးပြု၍ မရပါ။" };
    }

    const userRow = await db.prepare(
      `SELECT username, password_hash, is_active FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1`
    ).bind(username).first();

    if (!userRow || Number(userRow.is_active) === 0) {
      return { success: false, message: "အကောင့် ရှာမတွေ့ပါ သို့မဟုတ် ပိတ်သိမ်းထားပါသည်။" };
    }

    const { ok } = await verifyPassword(currentPassword, userRow.password_hash);
    if (!ok) {
      return { success: false, message: "လက်ရှိ Password (Current Password) မှားယွင်းနေပါသည်။" };
    }

    const newHash = await hashPassword(newPassword);
    try {
      await db.prepare(`
        UPDATE users
        SET password_hash = ?,
            must_change_password = 0,
            token_version = COALESCE(token_version, 1) + 1,
            updated_at = NOW()
        WHERE LOWER(username) = LOWER(?)
      `).bind(newHash, userRow.username).run();
    } catch (colErr: any) {
      if (!isMissingHardeningCol(colErr)) throw colErr;
      await db.prepare(
        `UPDATE users SET password_hash = ?, updated_at = NOW() WHERE LOWER(username) = LOWER(?)`
      ).bind(newHash, userRow.username).run();
    }

    return {
      success: true,
      reauthRequired: true,
      message: `${userRow.username} ၏ Password အား အောင်မြင်စွာ ပြောင်းလဲပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in changeOwnPassword:", err);
    return { success: false, message: "Password ပြောင်းလဲရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function getUsersList(db: any) {
  try {
    let rows: any[] = [];
    try {
      const res = await db.prepare(`
        SELECT
          u.id,
          u.username,
          u.role,
          u.name,
          u.is_active,
          u.password_hash,
          u.must_change_password,
          u.updated_at,
          u.created_at,
          COALESCE(la_agg.max_fail, 0) as fail_count,
          la_agg.max_locked_until as locked_until
        FROM users u
        LEFT JOIN (
          SELECT
            SPLIT_PART(username, '::', 1) as base_user,
            MAX(fail_count) as max_fail,
            MAX(locked_until) as max_locked_until
          FROM login_attempts
          GROUP BY SPLIT_PART(username, '::', 1)
        ) la_agg ON LOWER(u.username) = la_agg.base_user
        ORDER BY u.id ASC
      `).all();
      rows = res.results || [];
    } catch (colErr: any) {
      if (!isMissingHardeningCol(colErr)) throw colErr;
      const res = await db.prepare(`
        SELECT
          u.id,
          u.username,
          u.role,
          u.name,
          u.is_active,
          u.password_hash,
          u.updated_at,
          u.created_at,
          COALESCE(la_agg.max_fail, 0) as fail_count,
          la_agg.max_locked_until as locked_until
        FROM users u
        LEFT JOIN (
          SELECT
            SPLIT_PART(username, '::', 1) as base_user,
            MAX(fail_count) as max_fail,
            MAX(locked_until) as max_locked_until
          FROM login_attempts
          GROUP BY SPLIT_PART(username, '::', 1)
        ) la_agg ON LOWER(u.username) = la_agg.base_user
        ORDER BY u.id ASC
      `).all();
      rows = res.results || [];
    }

    const nowMs = Date.now();
    const list = rows.map((r: any) => {
      let isLocked = false;
      if (r.locked_until) {
        const lockedMs = parseUtcMs(r.locked_until);
        if (!isNaN(lockedMs) && lockedMs > nowMs) {
          isLocked = true;
        }
      }

      const rawHash = String(r.password_hash || "");
      const isDefaultPasswordWarning = r.must_change_password !== undefined
        ? Number(r.must_change_password) === 1 || !rawHash.startsWith("pbkdf2$")
        : !rawHash.startsWith("pbkdf2$");

      return {
        id: r.id,
        username: r.username,
        role: r.role,
        name: r.name || r.username,
        isActive: Number(r.is_active) === 1,
        is_active: Number(r.is_active),
        failCount: isLocked ? Number(r.fail_count || 0) : 0,
        isLocked,
        lockedUntil: isLocked ? r.locked_until : null,
        updatedAt: r.updated_at || r.created_at || "",
        isDefaultPasswordWarning
      };
    });

    return { success: true, data: list };
  } catch (err: any) {
    console.error("Error in getUsersList:", err);
    return { success: false, message: "User စာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function adminResetUserPassword(db: any, _userSession: any, body: any = {}) {
  try {
    const targetUsername = String(body.username || "").trim();
    const newPassword = String(body.newPassword || body.password || "").trim();

    if (!targetUsername) {
      return { success: false, message: "Password ပြောင်းမည့် Username လိုအပ်ပါသည်။" };
    }
    if (!newPassword || newPassword.length < 6) {
      return { success: false, message: "Password အသစ်သည် အနည်းဆုံး ၆ လုံး ရှိရပါမည်။" };
    }
    if (newPassword.length > 100) {
      return { success: false, message: "Password သည် စာလုံး ၁၀၀ ထက် မကျော်လွန်ရပါ။" };
    }
    if (newPassword === "Golden@2026") {
      return { success: false, message: "Default Password (Golden@2026) ကို အသုံးမပြုပါနှင့်။" };
    }

    const existing = await db.prepare(
      `SELECT username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1`
    ).bind(targetUsername).first();

    if (!existing) {
      return { success: false, message: `Username "${targetUsername}" ရှာမတွေ့ပါ။` };
    }

    const newHash = await hashPassword(newPassword);
    try {
      await db.prepare(`
        UPDATE users
        SET password_hash = ?,
            must_change_password = 0,
            token_version = COALESCE(token_version, 1) + 1,
            updated_at = NOW()
        WHERE LOWER(username) = LOWER(?)
      `).bind(newHash, existing.username).run();
    } catch (colErr: any) {
      if (!isMissingHardeningCol(colErr)) throw colErr;
      await db.prepare(
        `UPDATE users SET password_hash = ?, updated_at = NOW() WHERE LOWER(username) = LOWER(?)`
      ).bind(newHash, existing.username).run();
    }

    await resetLoginAttempts(db, existing.username.toLowerCase());

    return {
      success: true,
      username: existing.username,
      message: `${existing.username} ၏ Password အား Reset လုပ်ပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in adminResetUserPassword:", err);
    return { success: false, message: "Password Reset လုပ်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function toggleUserActive(db: any, userSession: any, body: any = {}) {
  try {
    const targetUsername = String(body.username || "").trim();
    if (!targetUsername) {
      return { success: false, message: "Username လိုအပ်ပါသည်။" };
    }
    if (targetUsername.toLowerCase() === String(userSession?.username || "").toLowerCase()) {
      return { success: false, message: "လက်ရှိ Login ဝင်ထားသော ကိုယ်ပိုင် Admin အကောင့်ကို ပိတ်သိမ်း၍ မရပါ။" };
    }

    const existing = await db.prepare(
      `SELECT username, is_active FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1`
    ).bind(targetUsername).first();

    if (!existing) {
      return { success: false, message: `Username "${targetUsername}" ရှာမတွေ့ပါ။` };
    }

    const nextActive = body.isActive !== undefined
      ? (body.isActive ? 1 : 0)
      : (Number(existing.is_active) === 1 ? 0 : 1);

    try {
      await db.prepare(`
        UPDATE users
        SET is_active = ?,
            token_version = CASE WHEN ? = 0 THEN COALESCE(token_version, 1) + 1 ELSE COALESCE(token_version, 1) END,
            updated_at = NOW()
        WHERE LOWER(username) = LOWER(?)
      `).bind(nextActive, nextActive, existing.username).run();
    } catch (colErr: any) {
      if (!isMissingHardeningCol(colErr)) throw colErr;
      await db.prepare(
        `UPDATE users SET is_active = ?, updated_at = NOW() WHERE LOWER(username) = LOWER(?)`
      ).bind(nextActive, existing.username).run();
    }

    return {
      success: true,
      username: existing.username,
      isActive: Boolean(nextActive),
      message: nextActive
        ? `${existing.username} အကောင့်အား ပြန်လည်ဖွင့်လှစ်ပြီးပါပြီ။`
        : `${existing.username} အကောင့်အား ပိတ်သိမ်းပြီးပါပြီ။`
    };
  } catch (err: any) {
    console.error("Error in toggleUserActive:", err);
    return { success: false, message: "Account status ပြောင်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function unlockUserAccount(db: any, _userSession: any, body: any = {}) {
  try {
    const targetUsername = String(body.username || "").trim();
    if (!targetUsername) {
      return { success: false, message: "Username လိုအပ်ပါသည်။" };
    }

    await resetLoginAttempts(db, targetUsername.toLowerCase());
    return {
      success: true,
      username: targetUsername,
      message: `${targetUsername} ၏ Lockout အား ဖြည်ပေးပြီးပါပြီ။`
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}
