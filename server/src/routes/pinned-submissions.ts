import { Router } from "express";
import { query } from "../db/pool.js";
import { FeatureStorageNotReadyError } from "../db/feature-storage.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam } from "../middleware/validate.js";
import { canAccessSchool } from "../services/submission-scope.js";
import { listPinnedSubmissions, pinSubmission, unpinSubmission } from "../services/pinned-submissions.js";

export const pinnedSubmissionsRouter: Router = Router();

pinnedSubmissionsRouter.use(requireAuth);

function callerId(req: { auth?: { userId: number } }): string {
  return String(req.auth!.userId);
}

function handleStorageError(err: unknown, next: (err: unknown) => void): void {
  if (err instanceof FeatureStorageNotReadyError) {
    next(new HttpError(503, "FEATURE_STORAGE_NOT_READY", "Pinned submissions are not ready yet."));
    return;
  }
  next(err);
}

/** A submission the caller may see: exists, not deleted, and in their school scope. */
async function assertVisibleSubmission(submissionId: number, req: { auth?: { role: string; schoolId: number | null } }): Promise<{ id: number; public_id: string }> {
  const row = (
    await query<{ id: number; public_id: string; school_id: number | null }>(
      `SELECT id, public_id, school_id FROM dbo.submissions WHERE id = @id AND deleted_at IS NULL`,
      { id: submissionId }
    )
  ).recordset[0];
  if (!row || !canAccessSchool(req.auth as { role: "ssa_admin" | "ssa_staff" | "school_staff"; schoolId: number | null }, row.school_id)) {
    throw new HttpError(404, "NOT_FOUND", "Submission not found.");
  }
  return row;
}

// GET /api/pinned-submissions — the caller's pins, newest first
pinnedSubmissionsRouter.get("/", async (req, res, next) => {
  try {
    const pins = await listPinnedSubmissions(callerId(req));
    res.json({ pinned: pins });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// POST /api/pinned-submissions/:submissionId — pin (idempotent)
pinnedSubmissionsRouter.post("/:submissionId", async (req, res, next) => {
  try {
    const submissionId = parseIdParam(req, "submissionId");
    const row = await assertVisibleSubmission(submissionId, req);
    const pin = await pinSubmission(callerId(req), row.id, row.public_id);
    res.status(201).json({ pinned: pin });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// DELETE /api/pinned-submissions/:submissionId — unpin
pinnedSubmissionsRouter.delete("/:submissionId", async (req, res, next) => {
  try {
    const submissionId = parseIdParam(req, "submissionId");
    await unpinSubmission(callerId(req), submissionId);
    res.status(204).end();
  } catch (err) {
    handleStorageError(err, next);
  }
});
