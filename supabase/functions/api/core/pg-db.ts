// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - POSTGRESQL ADAPTER & TRANSACTION ENGINE (V2.4 PRO)
 * File: supabase/functions/api/core/pg-db.ts
 */

import postgres from "https://deno.land/x/postgresjs@v3.4.4/mod.js";

let _sqlClient: any = null;

export function getSqlClient() {
  if (_sqlClient) return _sqlClient;

  const dbUrl = Deno.env.get("DATABASE_URL") || Deno.env.get("SUPABASE_DB_URL");
  if (!dbUrl) {
    throw new Error("Database URL environment variable is missing.");
  }

  _sqlClient = postgres(dbUrl, {
    prepare: false,
    max: 2,
    idle_timeout: 10,
    connect_timeout: 15,
    max_lifetime: 60 * 30,
    types: {
      bigint: postgres.BigInt
    }
  });
  return _sqlClient;
}

function convertPlaceholders(sqlText: string): string {
  let out = "";
  let idx = 1;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag: string | null = null;

  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === "\n") inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      out += ch;
      if (ch === "*" && next === "/") {
        out += "/";
        i++;
        inBlockComment = false;
      }
      continue;
    }

    if (dollarTag !== null) {
      if (sqlText.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length - 1;
        dollarTag = null;
      } else {
        out += ch;
      }
      continue;
    }

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += "'";
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '"' && next === '"') {
        out += '"';
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      out += "--";
      i++;
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "/*";
      i++;
      inBlockComment = true;
      continue;
    }
    if (ch === "'") {
      out += ch;
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      out += ch;
      inDouble = true;
      continue;
    }
    if (ch === "$") {
      const m = sqlText.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (m) {
        dollarTag = m[0];
        out += dollarTag;
        i += dollarTag.length - 1;
        continue;
      }
    }

    if (ch === "?") {
      out += `$${idx++}`;
    } else {
      out += ch;
    }
  }

  return out;
}

export function normalizeValue(v: any): any {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) {
    return v.toISOString().replace("T", " ").slice(0, 19);
  }
  if (typeof v === "bigint") {
    return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(v)
      : v.toString();
  }
  if (Array.isArray(v)) {
    return v.map(normalizeValue);
  }
  if (typeof v === "object") {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) {
      out[k] = normalizeValue(val);
    }
    return out;
  }
  return v;
}

export function normalizeRow(row: any) {
  if (!row || typeof row !== "object") return normalizeValue(row);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = normalizeValue(v);
  }
  return out;
}

function sanitizeParams(params: any[]) {
  return params.map((p) => (p === undefined ? null : p));
}

function getAffectedCount(rows: any): number {
  if (rows && typeof rows.count === "number" && Number.isFinite(rows.count)) {
    return rows.count;
  }
  return Array.isArray(rows) ? rows.length : 0;
}

class PreparedStatement {
  private sql: any;
  private queryText: string;
  private params: any[];

  constructor(sql: any, queryText: string, params: any[] = []) {
    this.sql = sql;
    this.queryText = queryText;
    this.params = params;
  }

  bind(...args: any[]) {
    return new PreparedStatement(this.sql, this.queryText, sanitizeParams(args));
  }

  _raw() {
    return {
      pgSql: convertPlaceholders(this.queryText),
      params: this.params
    };
  }

  async all() {
    const pgSql = convertPlaceholders(this.queryText);
    const rows = await this.sql.unsafe(pgSql, this.params);
    const normalized = Array.from(rows).map(normalizeRow);
    return {
      results: normalized,
      success: true,
      meta: { changes: getAffectedCount(rows) }
    };
  }

  async first(colName?: string) {
    const pgSql = convertPlaceholders(this.queryText);
    const rows = await this.sql.unsafe(pgSql, this.params);
    if (!rows || rows.length === 0) return null;
    const row = normalizeRow(rows[0]);
    if (colName) return row[colName] !== undefined ? row[colName] : null;
    return row;
  }

  async run() {
    const pgSql = convertPlaceholders(this.queryText);
    const rows = await this.sql.unsafe(pgSql, this.params);
    const normalized = Array.from(rows).map(normalizeRow);
    const firstId = normalized[0]?.id ?? null;
    return {
      results: normalized,
      success: true,
      meta: {
        last_row_id: firstId,
        changes: getAffectedCount(rows)
      }
    };
  }
}

function wrapDbClient(sqlOrTx: any, isNestedTx = false) {
  return {
    tx: sqlOrTx,
    prepare(queryText: string) {
      return new PreparedStatement(sqlOrTx, queryText, []);
    },
    async batch(statements: any[]) {
      if (!Array.isArray(statements) || statements.length === 0) return [];
      const execList = async (runner: any) => {
        const results = [];
        for (const stmt of statements) {
          const { pgSql, params } = stmt._raw();
          const rows = await runner.unsafe(pgSql, params);
          const normalized = Array.from(rows).map(normalizeRow);
          results.push({
            results: normalized,
            success: true,
            meta: { last_row_id: normalized[0]?.id ?? null, changes: getAffectedCount(rows) }
          });
        }
        return results;
      };
      if (isNestedTx) {
        return await execList(sqlOrTx);
      }
      return await sqlOrTx.begin(async (tx: any) => execList(tx));
    },
    async withTransaction(fn: (txDb: any, tx: any) => Promise<any>) {
      if (isNestedTx) {
        return await fn(wrapDbClient(sqlOrTx, true), sqlOrTx);
      }
      return await sqlOrTx.begin(async (tx: any) => {
        const txDb = wrapDbClient(tx, true);
        return await fn(txDb, tx);
      });
    },
    async raw(pgSql: string, params: any[] = []) {
      const rows = await sqlOrTx.unsafe(pgSql, sanitizeParams(params));
      return Array.from(rows).map(normalizeRow);
    }
  };
}

export function createPgDb() {
  const sql = getSqlClient();
  return wrapDbClient(sql, false);
}
