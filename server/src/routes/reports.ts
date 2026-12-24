import { Router } from "express";
import { query } from "../db/pool.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { isMissingColumnError } from "../services/submission-review.js";

export const reportsRouter: Router = Router();

reportsRouter.use(requireAuth);

interface Scope {
  clause: string;
  params: Record<string, string | number>;
}

/**
 * Builds the WHERE clause shared by every report: soft-deleted rows are
 * excluded, school staff are pinned to their school, and the optional
 * schoolYear / calendarType / schoolId filters apply the same way as on
 * Submissions. SSA staff may narrow a report to one school with `schoolId`.
 */
function buildScope(req: { auth?: { role: string; schoolId: number | null }; query: Record<string, unknown> }): Scope {
  const auth = req.auth!;
  const where: string[] = ["s.deleted_at IS NULL"];
  const params: Record<string, string | number> = {};
  // Test records are excluded from every report, including for SSA admins.
  where.push("(s.record_mode IS NULL OR s.record_mode = 'production')");
  if (auth.role === "school_staff") {
    where.push("s.school_id = @scopeSchool");
    params["scopeSchool"] = auth.schoolId ?? -1;
  } else if (typeof req.query["schoolId"] === "string" && req.query["schoolId"]) {
    const requested = Number(req.query["schoolId"]);
    if (Number.isInteger(requested) && requested > 0) {
      where.push("s.school_id = @schoolId");
      params["schoolId"] = requested;
    }
  }
  if (typeof req.query["schoolYear"] === "string" && req.query["schoolYear"]) {
    where.push("s.school_year = @schoolYear");
    params["schoolYear"] = req.query["schoolYear"];
  }
  if (typeof req.query["calendarType"] === "string" && req.query["calendarType"]) {
    const value = req.query["calendarType"];
    if (value === "track4") where.push("s.calendar_group = 'track4'");
    else if (value === "traditional") where.push("s.calendar_group = 'standard'");
  }
  return { clause: where.join(" AND "), params };
}

// ---------------------------------------------------------------------------
// GET /api/reports/summary — KPI tiles + outcome counts
// ---------------------------------------------------------------------------
interface ReportSummaryCounts {
  total: number;
  qualified: number;
  not_qualified: number;
  awaiting: number;
  flagged: number;
  reviewed: number;
  duplicates: number;
  schools: number;
}

/**
 * KPI counts. `flagged` is the "Outside window" tile: flagged and not yet
 * reviewed, matching the Submissions "Needs Review" tile. `reviewed` is the
 * acknowledged subset. Falls back to treating every row as not reviewed when
 * the hand-applied reviewed_at migration has not been run yet.
 */
async function reportSummaryCounts(
  clause: string,
  params: Record<string, string | number>
): Promise<{ recordset: Array<ReportSummaryCounts> }> {
  const text = (reviewedColumn: boolean) => `
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN s.qualified = 'yes' THEN 1 ELSE 0 END) AS qualified,
             SUM(CASE WHEN s.qualified = 'no' THEN 1 ELSE 0 END) AS not_qualified,
             SUM(CASE WHEN s.qualified IS NULL THEN 1 ELSE 0 END) AS awaiting,
             SUM(CASE WHEN ${
               reviewedColumn
                 ? "(s.window_status = 'outside' OR s.school_id IS NULL) AND s.reviewed_at IS NULL"
                 : "s.window_status = 'outside' OR s.school_id IS NULL"
             } THEN 1 ELSE 0 END) AS flagged,
             ${
               reviewedColumn
                 ? "SUM(CASE WHEN (s.window_status = 'outside' OR s.school_id IS NULL) AND s.reviewed_at IS NOT NULL THEN 1 ELSE 0 END)"
                 : "0"
             } AS reviewed,
             SUM(CASE WHEN s.is_duplicate = 1 THEN 1 ELSE 0 END) AS duplicates,
             COUNT(DISTINCT s.school_id) AS schools
      FROM dbo.submissions s WHERE ${clause}
      `;
  try {
    return await query<ReportSummaryCounts>(text(true), params);
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    return query<ReportSummaryCounts>(text(false), params);
  }
}

reportsRouter.get("/summary", async (req, res, next) => {
  try {
    const { clause, params } = buildScope(req);
    const result = await reportSummaryCounts(clause, params);
    const row = result.recordset[0];
    res.json({
      total: row?.total ?? 0,
      qualified: row?.qualified ?? 0,
      notQualified: row?.not_qualified ?? 0,
      awaiting: row?.awaiting ?? 0,
      flagged: row?.flagged ?? 0,
      reviewed: row?.reviewed ?? 0,
      duplicates: row?.duplicates ?? 0,
      schools: row?.schools ?? 0,
      // True when the numbers are limited to the caller's own school
      // (school staff), so the UI can label the view "Your school".
      mine: req.auth?.role === "school_staff"
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/reports/by-calendar — request counts per calendar type
// ---------------------------------------------------------------------------
reportsRouter.get("/by-calendar", async (req, res, next) => {
  try {
    const { clause, params } = buildScope(req);
    const result = await query<{ calendar_type: string; total: number }>(
      `
      SELECT s.calendar_type, COUNT(*) AS total
      FROM dbo.submissions s WHERE ${clause}
      GROUP BY s.calendar_type
      ORDER BY COUNT(*) DESC, s.calendar_type ASC
      `,
      params
    );
    res.json({
      calendars: result.recordset.map((r) => ({
        calendarType: r.calendar_type,
        total: r.total ?? 0
      }))
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/reports/by-week — requests per week, split Math vs ELA
// ---------------------------------------------------------------------------
reportsRouter.get("/by-week", async (req, res, next) => {
  try {
    const { clause, params } = buildScope(req);
    const result = await query<{ week_start: Date; math: number; ela: number }>(
      `
      SELECT DATEADD(day, DATEDIFF(day, '19000101', s.received_at) / 7 * 7, '19000101') AS week_start,
             SUM(CASE WHEN s.request_area = 'Math' THEN 1 ELSE 0 END) AS math,
             SUM(CASE WHEN s.request_area = 'ELA' THEN 1 ELSE 0 END) AS ela
      FROM dbo.submissions s
      WHERE ${clause}
      GROUP BY DATEADD(day, DATEDIFF(day, '19000101', s.received_at) / 7 * 7, '19000101')
      ORDER BY week_start ASC
      `,
      params
    );
    res.json({
      weeks: result.recordset.map((r) => ({
        weekStart: r.week_start.toISOString(),
        math: r.math ?? 0,
        ela: r.ela ?? 0
      }))
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/reports/by-school — top schools by request count (ssa_staff+)
// ---------------------------------------------------------------------------
reportsRouter.get("/by-school", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const { clause, params } = buildScope(req);
    const limit = Math.min(Math.max(Number(req.query["limit"] ?? 10) || 10, 1), 50);
    const result = await query<{ school_id: number; name: string; total: number }>(
      `
      SELECT TOP (@limit) s.school_id, sc.name, COUNT(*) AS total
      FROM dbo.submissions s
      JOIN dbo.schools sc ON sc.id = s.school_id
      WHERE ${clause}
      GROUP BY s.school_id, sc.name
      ORDER BY COUNT(*) DESC, sc.name ASC
      `,
      { ...params, limit }
    );
    res.json({
      schools: result.recordset.map((r) => ({
        schoolId: r.school_id,
        schoolName: r.name,
        total: r.total ?? 0
      }))
    });
  } catch (err) {
    next(err);
  }
});
