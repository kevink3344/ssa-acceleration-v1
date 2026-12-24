import { Router } from "express";
import { query } from "../db/pool.js";
import { isMissingColumnError } from "../services/submission-review.js";

export const statsRouter: Router = Router();

/**
 * PUBLIC: GET /api/stats
 *
 * Aggregate counts for the sign-in screen: active schools and total
 * submissions. No personal data leaves the database.
 *
 * Test records are never counted here, even for an SSA administrator: the
 * sign-in card is public and reads "0 submissions" until real data arrives.
 */
statsRouter.get("/", async (_req, res, next) => {
  try {
    const schools = await query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM dbo.schools WHERE is_active = 1`
    );
    const countSubmissions = async (clause: string) =>
      (await query<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.submissions WHERE ${clause}`)).recordset[0]?.n ?? 0;
    let submissions: number;
    try {
      submissions = await countSubmissions(
        "deleted_at IS NULL AND (record_mode IS NULL OR record_mode = 'production')"
      );
    } catch (err) {
      // record_mode (026) may not exist yet: count everything as before.
      if (!isMissingColumnError(err)) throw err;
      submissions = await countSubmissions("deleted_at IS NULL");
    }
    res.json({
      schools: schools.recordset[0]?.n ?? 0,
      submissions
    });
  } catch (err) {
    next(err);
  }
});
