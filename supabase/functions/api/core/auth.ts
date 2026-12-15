// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - AUTHENTICATION, JWT & BRUTE-FORCE DEFENSE ENGINE (V2.2)
 * File: supabase/functions/api/core/auth.ts
 */

const PBKDF2_ITERATIONS = 100000;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function base64UrlEncode(bytesOrStr: Uint8Array | string): string {
  const bytes = typeof bytesOrStr === "string" ? new TextEncoder().encode(bytesOrStr) : bytesOrStr;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecodeToString(str: string): string {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/").padEnd(str.length + (4 - (str.length % 4)) % 4, "=");
  return atob(padded);
}

function base64UrlDecodeToBytes(str: string): Uint8Array {
  const binary = base64UrlDecodeToString(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPassword(password: string, saltBytes: Uint8Array | null = null): Promise<string> {
  const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );

  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (!storedHash || !password) return { ok: false, needsRehash: false };

  if (storedHash.startsWith("pbkdf2$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return { ok: false, needsRehash: false };

    const iterations = parseInt(parts[1], 10) || PBKDF2_ITERATIONS;
    const salt = hexToBytes(parts[2]);
    const targetHashHex = parts[3];

    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );

    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: salt,
        iterations: iterations,
        hash: "SHA-256"
      },
      keyMaterial,
      256
    );

    const computedHex = bytesToHex(new Uint8Array(derivedBits));
    const ok = timingSafeEqualStr(computedHex, targetHashHex);
    return { ok, needsRehash: false };
  }

  const ok = timingSafeEqualStr(String(storedHash), String(password));
  return { ok, needsRehash: ok };
}

async function getHmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function createJwtToken(payload: any, secret: string, expiryHours = 8): Promise<string> {
  if (!secret) throw new Error("AUTH_SECRET is required to sign JWT.");

  const header = { alg: "HS256", typ: "JWT" };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const expTimestamp = Math.floor(Date.now() / 1000) + expiryHours * 3600;

  const fullPayload = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: expTimestamp
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));

  const key = await getHmacKey(secret);
  const signatureBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
  );
  const encodedSignature = base64UrlEncode(new Uint8Array(signatureBytes));

  return `${encodedHeader}.${encodedPayload}.${encodedSignature}`;
}

export async function verifyJwtToken(token: string, secret: string): Promise<any> {
  if (!token || !secret) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const key = await getHmacKey(secret);
    const signatureBytes = base64UrlDecodeToBytes(encodedSignature);

    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
    );

    if (!isValid) return null;

    const payload = JSON.parse(base64UrlDecodeToString(encodedPayload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < nowSec) {
      return null;
    }

    return payload;
  } catch (e) {
    return null;
  }
}

export function extractTokenFromRequest(request: Request, body: any = {}): string {
  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7).trim();
  }

  if (body && (body.token || body.authToken)) {
    return String(body.token || body.authToken).trim();
  }

  return "";
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP") || "";
  if (cfIp) return cfIp.trim();
  const fwd = request.headers.get("X-Forwarded-For") || "";
  if (fwd) return fwd.split(",")[0].trim();
  const realIp = request.headers.get("X-Real-IP") || "";
  return realIp.trim();
}

function makeLockoutKey(username: string, clientIp = ""): string {
  const cleanUser = String(username || "").toLowerCase().trim();
  const cleanIp = String(clientIp || "").trim();
  return cleanIp ? `${cleanUser}::${cleanIp}` : cleanUser;
}

function parseUtcTimestampMs(raw: any): number {
  if (!raw) return NaN;
  const s = String(raw).trim();
  if (s.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(s)) {
    return Date.parse(s);
  }
  return Date.parse(s.replace(" ", "T") + "Z");
}

export async function checkLoginLockout(db: any, username: string, clientIp = "") {
  if (!db || !username) return { locked: false };
  try {
    const key = makeLockoutKey(username, clientIp);
    const row = await db.prepare(
      `SELECT fail_count, locked_until FROM login_attempts WHERE username = ?`
    ).bind(key).first();

    if (!row || !row.locked_until) return { locked: false };

    const lockedUntilMs = parseUtcTimestampMs(row.locked_until);
    const nowMs = Date.now();

    if (!isNaN(lockedUntilMs) && lockedUntilMs > nowMs) {
      const remainingMinutes = Math.ceil((lockedUntilMs - nowMs) / 60000);
      return { locked: true, remainingMinutes };
    }

    return { locked: false };
  } catch (e) {
    return { locked: false };
  }
}

export async function recordLoginFailure(db: any, username: string, clientIp = "") {
  if (!db || !username) return false;
  try {
    const key = makeLockoutKey(username, clientIp);
    const existing = await db.prepare(
      `SELECT fail_count, locked_until FROM login_attempts WHERE username = ?`
    ).bind(key).first();

    let prevCount = existing ? Number(existing.fail_count || 0) : 0;
    if (existing?.locked_until) {
      const prevLockedMs = parseUtcTimestampMs(existing.locked_until);
      if (!isNaN(prevLockedMs) && prevLockedMs <= Date.now()) {
        // Lockout window already expired; grant a fresh attempt window
        prevCount = 0;
      }
    }

    const newFailCount = prevCount + 1;
    const shouldLock = newFailCount >= MAX_LOGIN_ATTEMPTS;

    const lockedUntil = shouldLock
      ? new Date(Date.now() + LOCKOUT_MINUTES * 60000).toISOString()
      : null;

    await db.prepare(`
      INSERT INTO login_attempts (username, fail_count, locked_until, last_attempt_at)
      VALUES (?, ?, ?, NOW())
      ON CONFLICT (username) DO UPDATE SET
        fail_count = EXCLUDED.fail_count,
        locked_until = EXCLUDED.locked_until,
        last_attempt_at = NOW()
    `).bind(key, newFailCount, lockedUntil).run();

    return shouldLock;
  } catch (e) {
    return false;
  }
}

export async function resetLoginAttempts(db: any, username: string, clientIp = "") {
  if (!db || !username) return;
  try {
    const cleanUser = String(username).toLowerCase().trim();
    if (clientIp) {
      const key = makeLockoutKey(cleanUser, clientIp);
      await db.prepare(
        `DELETE FROM login_attempts WHERE username = ? OR username = ?`
      ).bind(key, cleanUser).run();
    } else {
      await db.prepare(
        `DELETE FROM login_attempts WHERE username = ? OR username LIKE ?`
      ).bind(cleanUser, `${cleanUser}::%`).run();
    }
  } catch (e) { }
}
