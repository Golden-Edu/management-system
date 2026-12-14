// @ts-nocheck
import postgres from "postgres";

let _sqlClient: any = null;

export function getSqlClient() {
  if (_sqlClient) return _sqlClient;
  const dbUrl = Deno.env.get("DATABASE_URL") || Deno.env.get("SUPABASE_DB_URL");
  if (!dbUrl) {
    throw new Error("SUPABASE_DB_URL environment variable is missing.");
  }

  _sqlClient = postgres(dbUrl, {
    prepare: false, // Required for Supabase Transaction Pooler
    max: 5,
    idle_timeout: 20,
    connect_timeout: 15,
    types: {
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: unknown) => String(x),
        parse: (x: string) => Number(x)
      },
      numeric: {
        to: 1700,
        from: [1700],
        serialize: (x: unknown) => String(x),
        parse: (x: string) => parseFloat(x)
      }
    }
  });
  return _sqlClient;
}

function convertPlaceholders(sqlText: string): string {
  let out = "";
  let idx = 1;
  let inSingle = false;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sqlText[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === "?" && !inSingle) {
      out += `$${idx++}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeRow(row: any) {
  if (!row || typeof row !== "object") return row;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString().replace("T", " ").slice(0, 19);
    } else if (typeof v === "bigint") {
      out[k] = Number(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeParams(params: any[]) {
  return params.map((p) => (p === undefined ? null : p));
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
      meta: { changes: rows.count ?? normalized.length }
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
        changes: rows.count ?? normalized.length
      }
    };
  }
}

export function createPgDb() {
  const sql = getSqlClient();

  return {
    prepare(queryText: string) {
      return new PreparedStatement(sql, queryText, []);
    },

    async batch(statements: any[]) {
      if (!Array.isArray(statements) || statements.length === 0) return [];
      return await sql.begin(async (tx: any) => {
        const results = [];
        for (const stmt of statements) {
          const { pgSql, params } = stmt._raw();
          const rows = await tx.unsafe(pgSql, params);
          const normalized = Array.from(rows).map(normalizeRow);
          results.push({
            results: normalized,
            success: true,
            meta: {
              last_row_id: normalized[0]?.id ?? null,
              changes: rows.count ?? normalized.length
            }
          });
        }
        return results;
      });
    },

    async raw(pgSql: string, params: any[] = []) {
      const rows = await sql.unsafe(pgSql, sanitizeParams(params));
      return Array.from(rows).map(normalizeRow);
    }
  };
}
