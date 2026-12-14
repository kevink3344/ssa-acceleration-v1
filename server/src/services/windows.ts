import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

export type WindowStatus = "within" | "outside";

export interface WindowRow {
  id: number;
  school_year: string;
  standard_opens: Date;
  standard_closes: Date;
  track4_opens: Date;
  track4_closes: Date;
  is_active: boolean;
}

/** Calendar types that belong to the Track 4 window. */
export function calendarGroup(calendarType: string): "standard" | "track4" {
  return /track\s*4/i.test(calendarType) ? "track4" : "standard";
}

/**
 * Evaluates a submission time against the window chosen by calendar type.
 * The closing instant counts as inside.
 */
export function evaluateWindow(
  row: Pick<WindowRow, "standard_opens" | "standard_closes" | "track4_opens" | "track4_closes">,
  calendarType: string,
  receivedAt: Date
): WindowStatus {
  const group = calendarGroup(calendarType);
  const opens = group === "track4" ? row.track4_opens : row.standard_opens;
  const closes = group === "track4" ? row.track4_closes : row.standard_closes;
  const t = receivedAt.getTime();
  return t >= opens.getTime() && t <= closes.getTime() ? "within" : "outside";
}

export async function activeWindow(): Promise<WindowRow | null> {
  const result = await query<WindowRow>(`SELECT * FROM dbo.submission_windows WHERE is_active = 1`);
  return result.recordset[0] ?? null;
}

export async function windowForYear(schoolYear: string): Promise<WindowRow | null> {
  const result = await query<WindowRow>(`SELECT * FROM dbo.submission_windows WHERE school_year = @year`, {
    year: schoolYear
  });
  return result.recordset[0] ?? null;
}

/**
 * The year a new submission belongs to: the form's year when it is known,
 * otherwise the active year, otherwise the most recent year.
 */
export async function resolveSchoolYear(formYear?: string | null): Promise<{ year: string; window: WindowRow | null }> {
  if (formYear) {
    const window = await windowForYear(formYear);
    if (window) return { year: formYear, window };
  }
  const active = await activeWindow();
  if (active) return { year: active.school_year, window: active };
  const latest = await query<WindowRow>(
    `SELECT TOP 1 * FROM dbo.submission_windows ORDER BY school_year DESC`
  );
  const row = latest.recordset[0] ?? null;
  if (!row) {
    logger.warn("No submission windows configured; submissions will be flagged outside window");
    return { year: formYear ?? "unknown", window: null };
  }
  return { year: row.school_year, window: row };
}

/** "2026-2027" -> "Spring 2027". */
export function springLabel(schoolYear: string): string {
  const endYear = schoolYear.split("-")[1];
  return endYear ? `Spring ${endYear}` : schoolYear;
}

export type WindowLifecycle = "open" | "upcoming" | "closed";

/**
 * Derived status for a year, evaluated against "now":
 *   open     — now is inside either window
 *   upcoming — the first window has not started yet
 *   closed   — every window has ended
 */
export function windowStatus(
  row: Pick<WindowRow, "standard_opens" | "standard_closes" | "track4_opens" | "track4_closes">,
  now = new Date()
): WindowLifecycle {
  const t = now.getTime();
  const standardOpen = row.standard_opens.getTime() <= t && t <= row.standard_closes.getTime();
  const track4Open = row.track4_opens.getTime() <= t && t <= row.track4_closes.getTime();
  if (standardOpen || track4Open) return "open";
  const firstOpen = Math.min(row.standard_opens.getTime(), row.track4_opens.getTime());
  if (t < firstOpen) return "upcoming";
  return "closed";
}
