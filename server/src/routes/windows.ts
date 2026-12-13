import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { getPool, query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";

export const windowsRouter: Router = Router();

interface WindowRow {
  id: number;
  school_year: string;
  standard_opens: Date;
  standard_closes: Date;
  track4_opens: Date;
  track4_closes: Date;
  is_active: boolean;
  notes: string | null;
  updated_at: Date;
}

export type WindowStatus = "open" | "upcoming" | "closed";

/**
 * Derived status for a year, evaluated against "now":
 *   open     — now is inside either window
 *   upcoming — the first window has not started yet
 *   closed   — every window has ended
 */
export function windowStatus(row: WindowRow, now = new Date()): WindowStatus {
  const t = now.getTime();
  const standardOpen = row.standard_opens.getTime() <= t && t <= row.standard_closes.getTime();
  const track4Open = row.track4_opens.getTime() <= t && t <= row.track4_closes.getTime();
  if (standardOpen || track4Open) return "open";
  const firstOpen = Math.min(row.standard_opens.getTime(), row.track4_opens.getTime());
  if (t < firstOpen) return "upcoming";
  return "closed";
}

/** "2026-2027" -> "Spring 2027" (the spring of the ending year). */
export function springLabel(schoolYear: string): string {
  const endYear = schoolYear.split("-")[1];
  return endYear ? `Spring ${endYear}` : schoolYear;
}

function toApi(row: WindowRow, now = new Date()) {
  return {
    id: row.id,
    schoolYear: row.school_year,
    label: springLabel(row.school_year),
    standardOpens: row.standard_opens.toISOString(),
    standardCloses: row.standard_closes.toISOString(),
    track4Opens: row.track4_opens.toISOString(),
    track4Closes: row.track4_closes.toISOString(),
    isActive: row.is_active,
    status: windowStatus(row, now),
    notes: row.notes,
    updatedAt: row.updated_at.toISOString()
  };
}

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time")
  .transform((v) => new Date(v));

const windowBodySchema = z
  .object({
    schoolYear: z.string().regex(/^\d{4}-\d{4}$/, "Use the format 2027-2028"),
    standardOpens: isoDate,
    standardCloses: isoDate,
    track4Opens: isoDate,
    track4Closes: isoDate,
    notes: z.string().trim().max(500).optional()
  })
  .refine((v) => v.standardCloses > v.standardOpens, {
    message: "The close date must be after the open date",
    path: ["standardCloses"]
  })
  .refine((v) => v.track4Closes > v.track4Opens, {
    message: "The close date must be after the open date",
    path: ["track4Closes"]
  });

const updateWindowSchema = z
  .object({
    standardOpens: isoDate.optional(),
    standardCloses: isoDate.optional(),
    track4Opens: isoDate.optional(),
    track4Closes: isoDate.optional(),
    notes: z.string().trim().max(500).nullable().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

async function loadWindow(id: number): Promise<WindowRow> {
  const result = await query<WindowRow>("SELECT * FROM dbo.submission_windows WHERE id = @id", { id });
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "School year not found.");
  return row;
}

windowsRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/windows — every year, newest first, active year flagged
// ---------------------------------------------------------------------------
windowsRouter.get("/", async (_req, res, next) => {
  try {
    const rows = await query<WindowRow>(
      `SELECT * FROM dbo.submission_windows ORDER BY is_active DESC, school_year DESC`
    );
    const now = new Date();
    const windows = rows.recordset.map((r) => toApi(r, now));
    res.json({
      windows,
      active: windows.find((w) => w.isActive) ?? null,
      current: windows.find((w) => w.status === "open") ?? null
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/windows — add next year's dates
// ---------------------------------------------------------------------------
windowsRouter.post("/", requireRole("ssa_admin"), validateBody(windowBodySchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof windowBodySchema>;
    const existing = await query<{ id: number }>(
      "SELECT id FROM dbo.submission_windows WHERE school_year = @year",
      { year: body.schoolYear }
    );
    if (existing.recordset.length > 0) {
      throw new HttpError(409, "YEAR_EXISTS", "That school year already has windows.");
    }
    const inserted = await query<WindowRow>(
      `
      SET NOCOUNT ON;
      DECLARE @out TABLE (id INT, school_year NVARCHAR(9), standard_opens DATETIME2(3), standard_closes DATETIME2(3),
        track4_opens DATETIME2(3), track4_closes DATETIME2(3), is_active BIT, notes NVARCHAR(500), updated_at DATETIME2(3));
      INSERT INTO dbo.submission_windows
        (school_year, standard_opens, standard_closes, track4_opens, track4_closes, notes, updated_by_user_id)
      OUTPUT INSERTED.id, INSERTED.school_year, INSERTED.standard_opens, INSERTED.standard_closes,
             INSERTED.track4_opens, INSERTED.track4_closes, INSERTED.is_active, INSERTED.notes, INSERTED.updated_at
        INTO @out (id, school_year, standard_opens, standard_closes, track4_opens, track4_closes, is_active, notes, updated_at)
      VALUES (@year, @so, @sc, @to, @tc, @notes, @userId);
      SELECT * FROM @out;`,
      {
        year: body.schoolYear,
        so: body.standardOpens,
        sc: body.standardCloses,
        to: body.track4Opens,
        tc: body.track4Closes,
        notes: body.notes ?? null,
        userId: req.auth!.userId
      }
    );
    const row = inserted.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "window.created",
        entityType: "submission_window",
        entityId: row.id,
        after: body,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for window create")
    );
    res.status(201).json({ window: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/windows/:id — edit dates (audited; never re-evaluates history)
// ---------------------------------------------------------------------------
windowsRouter.patch("/:id", requireRole("ssa_admin"), validateBody(updateWindowSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as z.infer<typeof updateWindowSchema>;
    const before = await loadWindow(id);

    const merged = {
      standardOpens: body.standardOpens ?? before.standard_opens,
      standardCloses: body.standardCloses ?? before.standard_closes,
      track4Opens: body.track4Opens ?? before.track4_opens,
      track4Closes: body.track4Closes ?? before.track4_closes
    };
    if (merged.standardCloses <= merged.standardOpens) {
      throw new HttpError(422, "VALIDATION_FAILED", "The standard close date must be after the open date.");
    }
    if (merged.track4Closes <= merged.track4Opens) {
      throw new HttpError(422, "VALIDATION_FAILED", "The Track 4 close date must be after the open date.");
    }

    const updated = await query<WindowRow>(
      `
      UPDATE dbo.submission_windows
      SET standard_opens = @so, standard_closes = @sc, track4_opens = @to, track4_closes = @tc,
          notes = @notes, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id
      `,
      {
        id,
        so: merged.standardOpens,
        sc: merged.standardCloses,
        to: merged.track4Opens,
        tc: merged.track4Closes,
        notes: body.notes === undefined ? before.notes : body.notes,
        userId: req.auth!.userId
      }
    );
    const row = updated.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "window.updated",
        entityType: "submission_window",
        entityId: id,
        before: toApi(before),
        after: toApi(row),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for window update")
    );
    res.json({ window: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/windows/:id/activate — exactly one active year
// ---------------------------------------------------------------------------
windowsRouter.post("/:id/activate", requireRole("ssa_admin"), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const target = await loadWindow(id);
    const previous = await query<WindowRow>("SELECT * FROM dbo.submission_windows WHERE is_active = 1");

    const pool = await getPool();
    const tx = pool.transaction();
    await tx.begin();
    try {
      await tx.request().query("UPDATE dbo.submission_windows SET is_active = 0, updated_at = SYSUTCDATETIME() WHERE is_active = 1");
      await tx
        .request()
        .input("id", id)
        .input("userId", req.auth!.userId)
        .query("UPDATE dbo.submission_windows SET is_active = 1, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME() WHERE id = @id");
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }

    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "window.activated",
        entityType: "submission_window",
        entityId: id,
        before: { active: previous.recordset[0]?.school_year ?? null },
        after: { active: target.school_year },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for window activation")
    );
    const refreshed = await loadWindow(id);
    res.json({ window: toApi(refreshed) });
  } catch (err) {
    next(err);
  }
});
