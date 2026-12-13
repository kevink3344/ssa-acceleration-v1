import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closePool, getPool, isDatabaseConfigured, query } from "./pool.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

const here = dirname(fileURLToPath(import.meta.url));

function migrationsDir(): string {
  // dist/db -> ../migrations ; src/db -> ../../migrations
  for (const candidate of [resolve(here, "../migrations"), resolve(here, "../../migrations")]) {
    try {
      readdirSync(candidate);
      return candidate;
    } catch {
      // keep looking
    }
  }
  throw new Error("Could not locate the migrations directory");
}

/**
 * Applies every *.sql file in migrations/ in filename order, once, recording
 * each in dbo.schema_migrations. Each file runs in its own transaction.
 *
 * The database name is never interpolated into SQL: the pool connects to it
 * directly, and the runner only reads/writes dbo.schema_migrations.
 */
export async function runMigrations(): Promise<string[]> {
  if (!isDatabaseConfigured()) {
    throw new Error("Database is not configured (SQL_SERVER/SQL_USER or SQL_CONNECTION_STRING).");
  }

  await query(`
    IF OBJECT_ID('dbo.schema_migrations', 'U') IS NULL
    CREATE TABLE dbo.schema_migrations (
      name       NVARCHAR(255) NOT NULL CONSTRAINT PK_schema_migrations PRIMARY KEY,
      applied_at DATETIME2(3)  NOT NULL CONSTRAINT DF_schema_migrations_applied DEFAULT SYSUTCDATETIME()
    );
  `);

  const applied = new Set(
    (await query<{ name: string }>("SELECT name FROM dbo.schema_migrations")).recordset.map((r) => r.name)
  );

  const dir = migrationsDir();
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const text = readFileSync(join(dir, file), "utf8");
    const pool = await getPool();
    const transaction = pool.transaction();
    await transaction.begin();
    try {
      await transaction.request().batch(text);
      await transaction
        .request()
        .input("name", file)
        .query("INSERT INTO dbo.schema_migrations (name) VALUES (@name)");
      await transaction.commit();
      newlyApplied.push(file);
      logger.info({ file }, "Applied migration");
    } catch (err) {
      await transaction.rollback().catch(() => undefined);
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }
  return newlyApplied;
}

import { pathToFileURL } from "node:url";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMigrations()
    .then((applied) => {
      logger.info({ applied, database: env.SQL_DATABASE }, "Migrations complete");
    })
    .catch((err) => {
      logger.error({ err }, "Migrations failed");
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
