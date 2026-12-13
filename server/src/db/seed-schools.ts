import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { closePool, query } from "./pool.js";
import { env, resolveRepoPath } from "../config/env.js";
import { logger } from "../config/logger.js";
import { normalizeSchoolName } from "./schools-normalize.js";

export interface SchoolCsvRow {
  name: string;
  short_name: string;
  grade_span: string;
  calendar: string;
  is_track4: string;
  arcgis_tag: string;
}

/** Minimal CSV reader for the snapshot (no quoted commas in the data). */
export function parseSchoolsCsv(text: string): SchoolCsvRow[] {
  const [headerLine, ...lines] = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!headerLine) return [];
  const header = headerLine.split(",").map((h) => h.replace(/^"|"$/g, "").trim());
  return lines.map((line) => {
    const cells = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
    const row: Record<string, string> = {};
    header.forEach((key, i) => {
      row[key] = cells[i] ?? "";
    });
    return row as unknown as SchoolCsvRow;
  });
}

/**
 * Idempotent upsert of the school snapshot. Existing rows are updated by
 * normalized name; nothing is deleted. Manual rows are never overwritten.
 */
export async function seedSchools(rows: SchoolCsvRow[]): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;

  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    const normalized = normalizeSchoolName(name);
    const result = await query<{ action: string }>(
      `
      MERGE dbo.schools AS target
      USING (SELECT @normalized AS name_normalized) AS src
        ON target.name_normalized = src.name_normalized
      WHEN MATCHED AND target.source = 'arcgis' THEN
        UPDATE SET
          name = @name,
          short_name = @shortName,
          school_code = @code,
          grade_span = @gradeSpan,
          calendar = @calendar,
          is_track4 = @isTrack4,
          updated_at = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (name, name_normalized, short_name, school_code, grade_span, calendar, is_track4, source)
        VALUES (@name, @normalized, @shortName, @code, @gradeSpan, @calendar, @isTrack4, 'arcgis')
      OUTPUT $action AS action;
      `,
      {
        name,
        normalized,
        shortName: row.short_name || null,
        code: row.arcgis_tag || null,
        gradeSpan: row.grade_span || null,
        calendar: row.calendar || null,
        isTrack4: row.is_track4 === "1"
      }
    );
    const action = result.recordset[0]?.action;
    if (action === "INSERT") inserted += 1;
    else if (action === "UPDATE") updated += 1;
  }

  return { inserted, updated };
}

async function main(): Promise<void> {
  const file = resolveRepoPath(env.SCHOOLS_SEED_FILE);
  const rows = parseSchoolsCsv(readFileSync(file, "utf8"));
  const result = await seedSchools(rows);
  logger.info({ file, rows: rows.length, ...result }, "School seed complete");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((err) => {
      logger.error({ err }, "School seed failed");
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
