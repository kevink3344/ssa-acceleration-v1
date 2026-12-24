import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";
import { matchSchool, queueMatchReview, rememberAlias, type MatchMethod } from "../services/school-match.js";
import { isMissingColumnError } from "../services/submission-review.js";

export const schoolMatchRouter: Router = Router();

schoolMatchRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

interface ReviewRow {
  id: number;
  raw_value: string;
  normalized: string;
  suggested_school_id: number | null;
  suggested_name: string | null;
  confidence: number;
  submission_id: number | null;
  status: string;
  created_at: Date;
}

function toApi(row: ReviewRow) {
  return {
    id: row.id,
    rawValue: row.raw_value,
    normalized: row.normalized,
    suggestedSchoolId: row.suggested_school_id,
    suggestedSchoolName: row.suggested_name,
    confidence: Number(row.confidence),
    submissionId: row.submission_id,
    status: row.status,
    createdAt: row.created_at.toISOString()
  };
}

const SELECT_REVIEWS = `
  SELECT r.id, r.raw_value, r.normalized, r.suggested_school_id, s.name AS suggested_name,
         r.confidence, r.submission_id, r.status, r.created_at
  FROM dbo.school_match_reviews r
  LEFT JOIN dbo.schools s ON s.id = r.suggested_school_id
`;

// GET /api/school-match/reviews?status=pending
schoolMatchRouter.get("/reviews", async (req, res, next) => {
  try {
    const status = typeof req.query["status"] === "string" ? req.query["status"] : "pending";
    const rows = await query<ReviewRow>(
      `${SELECT_REVIEWS} WHERE r.status = @status ORDER BY r.created_at DESC`,
      { status }
    );
    res.json({ reviews: rows.recordset.map(toApi) });
  } catch (err) {
    next(err);
  }
});

const resolveSchema = z.object({
  schoolId: z.coerce.number().int().positive(),
  saveAlias: z.boolean().optional(),
  repoint: z.boolean().optional()
});

// POST /api/school-match/reviews/:id/resolve
schoolMatchRouter.post("/reviews/:id/resolve", validateBody(resolveSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as z.infer<typeof resolveSchema>;
    const review = await query<ReviewRow>(`${SELECT_REVIEWS} WHERE r.id = @id`, { id });
    const row = review.recordset[0];
    if (!row) throw new HttpError(404, "NOT_FOUND", "Review not found.");

    const school = await query<{ id: number; name: string }>(
      `SELECT id, name FROM dbo.schools WHERE id = @id AND is_active = 1`,
      { id: body.schoolId }
    );
    const target = school.recordset[0];
    if (!target) throw new HttpError(422, "INVALID_SCHOOL", "Choose an active school.");

    if (body.saveAlias !== false) {
      await rememberAlias(target.id, row.raw_value, "manual");
    }

    let repointed = 0;
    if (body.repoint !== false) {
      const updated = await query(
        `
        UPDATE dbo.submissions
        SET school_id = @schoolId, school_match_method = 'manual', school_match_confidence = 1,
            updated_at = SYSUTCDATETIME()
        WHERE school_name_raw = @raw AND deleted_at IS NULL
          AND (school_id IS NULL OR school_id <> @schoolId)
        `,
        { schoolId: target.id, raw: row.raw_value }
      );
      repointed = updated.rowsAffected[0] ?? 0;
    }

    await query(
      `
      UPDATE dbo.school_match_reviews
      SET status = 'resolved', resolved_school_id = @schoolId, resolved_by_user_id = @userId, resolved_at = SYSUTCDATETIME()
      WHERE id = @id
      `,
      { id, schoolId: target.id, userId: req.auth!.userId }
    );

    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "school_match.resolved",
        entityType: "school_match_review",
        entityId: id,
        before: { raw: row.raw_value, suggested: row.suggested_school_id, confidence: row.confidence },
        after: { schoolId: target.id, school: target.name, repointed },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for school match resolve")
    );

    res.json({ message: "Match confirmed.", school: target.name, repointed });
  } catch (err) {
    next(err);
  }
});

// POST /api/school-match/reviews/:id/ignore
schoolMatchRouter.post("/reviews/:id/ignore", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    await query(
      `UPDATE dbo.school_match_reviews SET status = 'ignored', resolved_by_user_id = @userId, resolved_at = SYSUTCDATETIME() WHERE id = @id`,
      { id, userId: req.auth!.userId }
    );
    res.json({ message: "Ignored." });
  } catch (err) {
    next(err);
  }
});

// POST /api/school-match/preview — try a name without saving anything
const previewSchema = z.object({ name: z.string().trim().min(1).max(200) });
schoolMatchRouter.post("/preview", validateBody(previewSchema), async (req, res, next) => {
  try {
    const { name } = req.body as { name: string };
    const result = await matchSchool(name);
    res.json({
      schoolId: result.schoolId,
      schoolName: result.candidateName,
      method: result.method as MatchMethod,
      confidence: result.confidence,
      accepted: result.accepted,
      needsReview: result.needsReview
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/school-match/aliases
schoolMatchRouter.get("/aliases", async (_req, res, next) => {
  try {
    const rows = await query<{
      id: number;
      alias: string;
      source: string;
      school_id: number;
      name: string;
      created_at: Date;
    }>(
      `
      SELECT a.id, a.alias, a.source, a.school_id, s.name, a.created_at
      FROM dbo.school_aliases a
      JOIN dbo.schools s ON s.id = a.school_id
      ORDER BY a.created_at DESC
      `
    );
    res.json({
      aliases: rows.recordset.map((r) => ({
        id: r.id,
        alias: r.alias,
        source: r.source,
        schoolId: r.school_id,
        schoolName: r.name,
        createdAt: r.created_at.toISOString()
      }))
    });
  } catch (err) {
    next(err);
  }
});

// Re-queue any submission whose school is still unresolved so an admin can fix it.
// Test records are skipped: they are hidden from staff and not worth matching.
schoolMatchRouter.post("/requeue-unresolved", async (req, res, next) => {
  try {
    const select = (withMode: boolean) =>
      `SELECT id, school_name_raw FROM dbo.submissions WHERE school_id IS NULL AND deleted_at IS NULL${
        withMode ? " AND (record_mode IS NULL OR record_mode = 'production')" : ""
      }`;
    let rows: { recordset: Array<{ id: number; school_name_raw: string }> };
    try {
      rows = await query<{ id: number; school_name_raw: string }>(select(true));
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      rows = await query<{ id: number; school_name_raw: string }>(select(false));
    }
    for (const row of rows.recordset) {
      const result = await matchSchool(row.school_name_raw);
      await queueMatchReview(row.school_name_raw, result, row.id);
    }
    res.json({ queued: rows.recordset.length });
  } catch (err) {
    next(err);
  }
});
