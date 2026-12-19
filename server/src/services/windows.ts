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

/** A named window definition for a school year (one row in submission_window_ranges). */
export interface WindowRangeRow {
  id: number;
  window_id: number;
  school_year: string;
  name: string;
  /** Comma-separated calendar types this window covers, e.g. "Track 4". */
  calendar_types: string;
  opens_at: Date;
  closes_at: Date;
  is_active: boolean;
}

/** Calendar types that belong to the Track 4 window. */
export function calendarGroup(calendarType: string): "standard" | "track4" {
  return /track\s*4/i.test(calendarType) ? "track4" : "standard";
}

/** Splits a stored calendar_types list into trimmed, lower-cased values. */
export function parseCalendarTypes(calendarTypes: string): string[] {
  return calendarTypes
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** True when this range's calendar_types list covers the calendar type. */
export function rangeCovers(range: Pick<WindowRangeRow, "calendar_types">, calendarType: string): boolean {
  const wanted = calendarType.trim().toLowerCase();
  const types = parseCalendarTypes(range.calendar_types);
  if (types.includes(wanted)) return true;
  // Track 4 is matched loosely ("Track 4", "Track 4 Only").
  if (/track\s*4/i.test(calendarType)) return types.some((t) => /track\s*4/i.test(t));
  return false;
}

/**
 * Picks the window range for a submission's calendar type: an exact calendar
 * type match first, then the group fallback (Track 4 → a Track 4 range,
 * everything else → the Standard range). Only active ranges are considered.
 */
export function findWindowRange(
  ranges: WindowRangeRow[],
  calendarType: string
): WindowRangeRow | null {
  const active = ranges.filter((r) => r.is_active);
  const exact = active.find((r) => parseCalendarTypes(r.calendar_types).includes(calendarType.trim().toLowerCase()));
  if (exact) return exact;
  const group = calendarGroup(calendarType);
  if (group === "track4") {
    return active.find((r) => parseCalendarTypes(r.calendar_types).some((t) => /track\s*4/i.test(t))) ?? null;
  }
  return active.find((r) => /standard/i.test(r.name)) ?? null;
}

/**
 * Evaluates a received time against the matching window range. The closing
 * instant counts as inside. No matching range → outside.
 */
export function evaluateWindowRange(
  ranges: WindowRangeRow[],
  calendarType: string,
  receivedAt: Date
): { status: WindowStatus; range: WindowRangeRow | null } {
  const range = findWindowRange(ranges, calendarType);
  if (!range) return { status: "outside", range: null };
  const t = receivedAt.getTime();
  return t >= range.opens_at.getTime() && t <= range.closes_at.getTime()
    ? { status: "within", range }
    : { status: "outside", range: null };
}

/** All ranges for a school year (active and inactive), newest first. */
export async function windowRangesForYear(schoolYear: string): Promise<WindowRangeRow[]> {
  const result = await query<WindowRangeRow>(
    `SELECT id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active
     FROM dbo.submission_window_ranges
     WHERE school_year = @year
     ORDER BY is_active DESC, opens_at ASC, id ASC`,
    { year: schoolYear }
  );
  return result.recordset;
}

/** Active ranges for a school year. */
export async function activeWindowRanges(schoolYear: string): Promise<WindowRangeRow[]> {
  const result = await query<WindowRangeRow>(
    `SELECT id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active
     FROM dbo.submission_window_ranges
     WHERE school_year = @year AND is_active = 1
     ORDER BY opens_at ASC, id ASC`,
    { year: schoolYear }
  );
  return result.recordset;
}

/** Lifecycle for a set of ranges: open if any active range covers now. */
export function windowRangeStatus(
  ranges: Pick<WindowRangeRow, "opens_at" | "closes_at" | "is_active">[],
  now = new Date()
): WindowLifecycle {
  const active = ranges.filter((r) => r.is_active);
  if (active.length === 0) return "closed";
  const t = now.getTime();
  if (active.some((r) => r.opens_at.getTime() <= t && t <= r.closes_at.getTime())) return "open";
  const firstOpen = Math.min(...active.map((r) => r.opens_at.getTime()));
  return t < firstOpen ? "upcoming" : "closed";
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

export interface ExceptionWindowRow {
  id: number;
  name: string;
  school_year: string;
  opens_at: Date;
  closes_at: Date;
  is_active: boolean;
}

/**
 * First active exception window covering the received time. Exception windows
 * apply to every school, so no school check is needed. The closing instant
 * counts as inside, matching evaluateWindow.
 */
export function findExceptionWindow(
  exceptions: ExceptionWindowRow[],
  receivedAt: Date
): ExceptionWindowRow | null {
  const t = receivedAt.getTime();
  return (
    exceptions.find(
      (e) => e.is_active && t >= e.opens_at.getTime() && t <= e.closes_at.getTime()
    ) ?? null
  );
}

/** Active exception windows for a school year, newest first. */
export async function activeExceptionWindows(schoolYear: string): Promise<ExceptionWindowRow[]> {
  const result = await query<ExceptionWindowRow>(
    `SELECT id, name, school_year, opens_at, closes_at, is_active
     FROM dbo.exception_windows
     WHERE school_year = @year AND is_active = 1
     ORDER BY created_at DESC, id DESC`,
    { year: schoolYear }
  );
  return result.recordset;
}

/**
 * Evaluates a received time against the year's window ranges, then against the
 * year's active exception windows when the yearly window says "outside".
 * Returns the effective status, the matched range, and the matching exception.
 */
export async function evaluateWindowWithExceptions(
  ranges: WindowRangeRow[],
  schoolYear: string,
  calendarType: string,
  receivedAt: Date
): Promise<{ status: WindowStatus; range: WindowRangeRow | null; exception: ExceptionWindowRow | null }> {
  const { status, range } = evaluateWindowRange(ranges, calendarType, receivedAt);
  if (status === "within") return { status, range, exception: null };
  const exceptions = await activeExceptionWindows(schoolYear);
  const exception = findExceptionWindow(exceptions, receivedAt);
  if (exception) return { status: "within", range: null, exception };
  return { status: "outside", range: null, exception: null };
}

export async function windowForYear(schoolYear: string): Promise<WindowRow | null> {
  const result = await query<WindowRow>(`SELECT * FROM dbo.submission_windows WHERE school_year = @year`, {
    year: schoolYear
  });
  return result.recordset[0] ?? null;
}

/**
 * The school year a submission belongs to, derived from the date: the
 * Spring window for a calendar year (e.g. Jan 2027 → 2026-2027). The forms
 * are reused every year, so the year is never taken from the form_key.
 */
export function schoolYearForDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0 = January
  // January–July belongs to the Spring of this calendar year; August–December
  // already belongs to the next Spring (the Fall intake for the coming window).
  const springYear = month >= 7 ? year + 1 : year;
  return `${springYear - 1}-${springYear}`;
}

/**
 * The year a new submission belongs to: the active year when one is set,
 * otherwise the year derived from the date, otherwise the most recent year.
 * `formYear` is only used as a last resort for legacy callers.
 */
export async function resolveSchoolYear(formYear?: string | null): Promise<{ year: string; window: WindowRow | null }> {
  const active = await activeWindow();
  if (active) return { year: active.school_year, window: active };
  const derived = schoolYearForDate();
  const derivedWindow = await windowForYear(derived);
  if (derivedWindow) return { year: derived, window: derivedWindow };
  if (formYear) {
    const window = await windowForYear(formYear);
    if (window) return { year: formYear, window };
  }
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
