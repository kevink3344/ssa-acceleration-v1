import sql from "mssql";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

let poolPromise: Promise<sql.ConnectionPool> | null = null;

function connectionConfig(): sql.config {
  if (env.SQL_CONNECTION_STRING) {
    return sql.ConnectionPool.parseConnectionString(env.SQL_CONNECTION_STRING);
  }
  return {
    server: env.SQL_SERVER,
    port: env.SQL_PORT,
    database: env.SQL_DATABASE,
    user: env.SQL_USER,
    password: env.SQL_PASSWORD,
    options: {
      encrypt: env.SQL_ENCRYPT,
      trustServerCertificate: env.SQL_TRUST_SERVER_CERTIFICATE
    },
    connectionTimeout: 15000,
    requestTimeout: 30000,
    pool: { min: 0, max: 10, idleTimeoutMillis: 30000 }
  };
}

/** True when a database is configured at all (user + server). */
export function isDatabaseConfigured(): boolean {
  return Boolean(env.SQL_CONNECTION_STRING) || (env.SQL_SERVER.length > 0 && env.SQL_USER.length > 0);
}

export function getPool(): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(connectionConfig());
    pool.on("error", (err) => logger.error({ err }, "SQL pool error"));
    const connecting: Promise<sql.ConnectionPool> = pool.connect().catch((err) => {
      poolPromise = null;
      throw err;
    });
    poolPromise = connecting;
  }
  return poolPromise;
}

/** Runs a parameterized query. Never interpolate user input into SQL text. */
export async function query<T = unknown>(
  text: string,
  params: Record<string, string | number | boolean | null | Date | Buffer> = {}
): Promise<sql.IResult<T>> {
  const pool = await getPool();
  const request = pool.request();
  for (const [name, value] of Object.entries(params)) {
    request.input(name, value);
  }
  try {
    return await request.query<T>(text);
  } catch (err) {
    // Log the failing statement (never the parameter values) so a syntax or
    // schema error can be traced without reproducing it by hand.
    logger.error(
      {
        sql: text.replace(/\s+/g, " ").trim().slice(0, 500),
        params: Object.keys(params),
        number: (err as { number?: number }).number
      },
      "SQL query failed"
    );
    throw err;
  }
}

/** Lightweight liveness probe used by /health. */
export async function checkDatabase(): Promise<"up" | "down" | "not_configured"> {
  if (!isDatabaseConfigured()) return "not_configured";
  try {
    await query("SELECT 1 AS ok");
    return "up";
  } catch (err) {
    logger.warn({ err }, "Database health check failed");
    return "down";
  }
}

export async function closePool(): Promise<void> {
  if (!poolPromise) return;
  const pool = await poolPromise.catch(() => null);
  poolPromise = null;
  if (pool) await pool.close();
}
