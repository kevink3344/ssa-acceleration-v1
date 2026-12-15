import { Router } from "express";
import { query } from "../db/pool.js";

export const statsRouter: Router = Router();

/**
 * PUBLIC: GET /api/stats
 *
 * Aggregate counts for the sign-in screen: active schools and total
 * submissions. No personal data leaves the database.
 */
statsRouter.get("/", async (_req, res, next) => {
  try {
    const schools = await query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM dbo.schools WHERE is_active = 1`
    );
    const submissions = await query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM dbo.submissions WHERE deleted_at IS NULL`
    );
    res.json({
      schools: schools.recordset[0]?.n ?? 0,
      submissions: submissions.recordset[0]?.n ?? 0
    });
  } catch (err) {
    next(err);
  }
});
