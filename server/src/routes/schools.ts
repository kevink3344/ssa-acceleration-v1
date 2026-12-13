import { Router } from "express";
import { query } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";

export const schoolsRouter: Router = Router();

interface SchoolRow {
  id: number;
  name: string;
  short_name: string | null;
  grade_span: string | null;
  calendar: string | null;
  is_track4: boolean;
}

/**
 * GET /api/schools — the canonical list for dropdowns.
 * Public so the registration screen can populate before sign-in.
 */
schoolsRouter.get("/", async (req, res, next) => {
  try {
    const includeInactive = req.query["includeInactive"] === "true";
    const rows = await query<SchoolRow>(
      `
      SELECT id, name, short_name, grade_span, calendar, is_track4
      FROM dbo.schools
      ${includeInactive ? "" : "WHERE is_active = 1"}
      ORDER BY name
      `
    );
    res.json({
      schools: rows.recordset.map((r) => ({
        id: r.id,
        name: r.name,
        shortName: r.short_name,
        gradeSpan: r.grade_span,
        calendar: r.calendar,
        isTrack4: r.is_track4
      }))
    });
  } catch (err) {
    next(err);
  }
});

// The full list is public; everything else requires a signed-in staff member.
schoolsRouter.use(requireAuth);
