import { pathToFileURL } from "node:url";
import sql from "mssql";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { logger } from "../config/logger.js";

/**
 * One-time copy of all application data from the source database to the
 * production database. Schema + reference data (schools, forms, submission
 * windows) are already in production; this copies the remaining tables in
 * foreign-key order, preserving identity values.
 *
 * Reads source settings from SQL_* and target settings from SQL_*_PROD in the
 * repository .env. Run with:
 *   npx tsx server/src/db/copy-to-prod.ts
 */

function loadEnvFile(): Record<string, string> {
  const candidates = [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../.env")];
  for (const file of candidates) {
    try {
      const text = readFileSync(file, "utf8");
      const out: Record<string, string> = {};
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!m || m[1] === undefined || m[2] === undefined) continue;
        let value = m[2].trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        out[m[1]] = value;
      }
      return out;
    } catch {
      // try next
    }
  }
  throw new Error("Could not locate .env");
}

function config(env: Record<string, string>, prod: boolean): sql.config {
  const get = (key: string, fallback = "") => (prod ? env[`${key}_PROD`] ?? env[key] ?? fallback : env[key] ?? fallback);
  return {
    server: get("SQL_SERVER"),
    port: Number(get("SQL_PORT", "1433")),
    database: get("SQL_DATABASE"),
    user: get("SQL_USER"),
    password: get("SQL_PASSWORD"),
    options: { encrypt: true, trustServerCertificate: false },
    connectionTimeout: 30000,
    requestTimeout: 120000,
    pool: { min: 0, max: 5, idleTimeoutMillis: 30000 }
  };
}

interface TableSpec {
  table: string;
  identity: boolean;
  columns: string[];
  orderBy: string;
}

// FK-safe order: parents before children.
const TABLES: TableSpec[] = [
  {
    table: "users",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "email", "email_normalized", "password_hash", "first_name", "last_name", "role",
      "school_id", "status", "email_verified_at", "approved_at", "approved_by_user_id",
      "rejected_at", "rejected_by_user_id", "rejection_reason", "failed_login_count",
      "locked_until", "last_login_at", "created_at", "updated_at"
    ]
  },
  {
    table: "settings",
    identity: false,
    orderBy: "setting_key",
    columns: ["setting_key", "setting_value", "updated_by_user_id", "updated_at"]
  },
  {
    table: "student_id_webhooks",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "name", "url", "timeout_ms", "auth_header", "auth_value_enc", "is_active",
      "sort_order", "last_checked_at", "last_check_ok", "last_check_status", "last_check_ms",
      "created_at", "updated_at"
    ]
  },
  {
    table: "submissions",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "public_id", "form_id", "form_key", "school_id", "school_name_raw",
      "school_match_method", "school_match_confidence", "school_year", "calendar_type",
      "calendar_group", "school_level", "student_first_name", "student_last_name",
      "student_grade_level", "student_id", "student_canvas_id", "student_id_verified",
      "student_id_checked_at", "student_id_check_error", "parent_name", "email",
      "request_area", "homeroom_teacher", "is_duplicate", "duplicate_of_id", "window_status",
      "window_id", "received_at", "source", "created_by_user_id", "qualified", "qualified_at",
      "qualified_by_user_id", "parent_permission", "current_placement", "additional_information",
      "score", "score_note", "ssa_folder", "deleted_at", "created_at", "updated_at"
    ]
  },
  {
    table: "submission_comments",
    identity: true,
    orderBy: "id",
    columns: ["id", "submission_id", "user_id", "author_label", "body", "event_type", "created_at"]
  },
  {
    table: "student_id_checks",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "submission_id", "webhook_id", "webhook_name", "status", "canvas_id",
      "latency_ms", "error", "checked_at"
    ]
  },
  {
    table: "webhook_events",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "source", "received_at", "remote_ip", "user_agent", "auth_result", "status",
      "http_status", "error_code", "error", "form_id", "submission_id", "public_id",
      "payload_raw", "payload_bytes", "payload_hash", "replay_of", "replayed_by", "origin"
    ]
  },
  {
    table: "audit_log",
    identity: true,
    orderBy: "id",
    columns: [
      "id", "actor_user_id", "actor_label", "action", "entity_type", "entity_id",
      "before_json", "after_json", "ip", "created_at"
    ]
  },
  {
    table: "email_verification_tokens",
    identity: true,
    orderBy: "id",
    columns: ["id", "user_id", "token_hash", "expires_at", "used_at", "created_at"]
  },
  {
    table: "refresh_tokens",
    identity: true,
    orderBy: "id",
    columns: ["id", "user_id", "token_hash", "expires_at", "revoked_at", "replaced_by_hash", "created_at"]
  }
];

async function copyTable(
  source: sql.ConnectionPool,
  target: sql.ConnectionPool,
  spec: TableSpec
): Promise<{ table: string; rows: number }> {
  const cols = spec.columns.map((c) => `[${c}]`).join(", ");
  const result = await source.request().query(`SELECT ${cols} FROM dbo.[${spec.table}] ORDER BY [${spec.orderBy}]`);
  const rows = result.recordset as Array<Record<string, unknown>>;
  if (rows.length === 0) return { table: spec.table, rows: 0 };

  const existing = await target.request().query(`SELECT COUNT(*) AS n FROM dbo.[${spec.table}]`);
  if ((existing.recordset[0] as { n: number }).n > 0) {
    logger.warn({ table: spec.table }, "Target table is not empty; skipping to avoid duplicates");
    return { table: spec.table, rows: 0 };
  }

  const tx = target.transaction();
  await tx.begin();
  try {
    if (spec.identity) {
      await tx.request().batch(`SET IDENTITY_INSERT dbo.[${spec.table}] ON`);
    }
    for (const row of rows) {
      const request = tx.request();
      const placeholders = spec.columns.map((c, i) => {
        const name = `p${i}`;
        const value = row[c];
        if (value instanceof Date) request.input(name, sql.DateTime2(3), value);
        else if (typeof value === "number") request.input(name, Number.isInteger(value) ? sql.Int : sql.Decimal(18, 6), value);
        else if (typeof value === "boolean") request.input(name, sql.Bit, value);
        else request.input(name, sql.NVarChar(sql.MAX), value === null || value === undefined ? null : String(value));
        return `@${name}`;
      });
      await request.query(
        `INSERT INTO dbo.[${spec.table}] (${cols}) VALUES (${placeholders.join(", ")})`
      );
    }
    if (spec.identity) {
      await tx.request().batch(`SET IDENTITY_INSERT dbo.[${spec.table}] OFF`);
    }
    await tx.commit();

    if (spec.identity) {
      const maxId = await target
        .request()
        .query(`SELECT ISNULL(MAX([${spec.orderBy}]), 0) AS maxId FROM dbo.[${spec.table}]`);
      const max = (maxId.recordset[0] as { maxId: number }).maxId;
      await target
        .request()
        .batch(`DBCC CHECKIDENT ('dbo.[${spec.table}]', RESEED, ${max}) WITH NO_INFOMSGS`);
    }
    return { table: spec.table, rows: rows.length };
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw new Error(`Copy of ${spec.table} failed: ${(err as Error).message}`);
  }
}

async function main(): Promise<void> {
  const env = loadEnvFile();
  const sourcePool = await new sql.ConnectionPool(config(env, false)).connect();
  const targetPool = await new sql.ConnectionPool(config(env, true)).connect();
  try {
    const summary: Array<{ table: string; rows: number }> = [];
    for (const spec of TABLES) {
      summary.push(await copyTable(sourcePool, targetPool, spec));
    }
    logger.info({ summary }, "Production data copy complete");
  } finally {
    await sourcePool.close().catch(() => undefined);
    await targetPool.close().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((err) => {
      logger.error({ err }, "Production data copy failed");
      process.exitCode = 1;
    });
}
