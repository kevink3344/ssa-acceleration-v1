import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";

export const exceptionWindowsRouter: Router = Router();

interface ExceptionWindowRow {
  id: number;
  name: string;
  school_year: string;
  opens_at: Date;
  closes_at: Date;
  is_active: boolean;
  notes: string | null;
  created_by_user_id: number | null;
  created_at: Date;
  updated_at: Date;
}

function toApi(row: ExceptionWindowRow, now = new Date()) {
  const t = now.getTime();
  const status =
    row.is_active && t >= row.opens_at.getTime() && t <= row.closes_at.getTime()
      ? "open"
      : t < row.opens_at.getTime()
        ? "upcoming"
        : "closed";
  return {
    id: row.id,
    name: row.name,
    schoolYear: row.school_year,
    opensAt: row.opens_at.toISOString(),
    closesAt: row.closes_at.toISOString(),
    isActive: row.is_active,
    status,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time")
  .transform((v) => new Date(v));

const createSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    schoolYear: z.string().regex(/^\d{4}-\d{4}$/, "Use the format 2027-2028"),
    opensAt: isoDate,
    closesAt: isoDate,
    notes: z.string().trim().max(500).optional()
  })
  .refine((v) => v.closesAt > v.opensAt, {
    message: "The close date must be after the open date",
    path: ["closesAt"]
  });

const updateSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120).optional(),
    opensAt: isoDate.optional(),
    closesAt: isoDate.optional(),
    isActive: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

async function loadException(id: number): Promise<ExceptionWindowRow> {
  const result = await query<ExceptionWindowRow>("SELECT * FROM dbo.exception_windows WHERE id = @id", { id });
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Exception window not found.");
  return row;
}

exceptionWindowsRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

// ---------------------------------------------------------------------------
// GET /api/windows/exceptions?schoolYear=2026-2027
// ---------------------------------------------------------------------------
exceptionWindowsRouter.get("/", async (req, res, next) => {
  try {
    const schoolYear = typeof req.query["schoolYear"] === "string" ? req.query["schoolYear"] : undefined;
    const rows = schoolYear
      ? await query<ExceptionWindowRow>(
          `SELECT * FROM dbo.exception_windows WHERE school_year = @year ORDER BY is_active DESC, opens_at DESC, id DESC`,
          { year: schoolYear }
        )
      : await query<ExceptionWindowRow>(
          `SELECT * FROM dbo.exception_windows ORDER BY school_year DESC, is_active DESC, opens_at DESC, id DESC`
        );
    const now = new Date();
    res.json({ exceptions: rows.recordset.map((r) => toApi(r, now)) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/windows/exceptions
// ---------------------------------------------------------------------------
exceptionWindowsRouter.post("/", validateBody(createSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createSchema>;
    const inserted = await query<ExceptionWindowRow>(
      `
      SET NOCOUNT ON;
      DECLARE @out TABLE (id INT, name NVARCHAR(120), school_year NVARCHAR(9), opens_at DATETIME2(3),
        closes_at DATETIME2(3), is_active BIT, notes NVARCHAR(500), created_by_user_id INT,
        created_at DATETIME2(3), updated_at DATETIME2(3));
      INSERT INTO dbo.exception_windows (name, school_year, opens_at, closes_at, notes, created_by_user_id)
      OUTPUT INSERTED.id, INSERTED.name, INSERTED.school_year, INSERTED.opens_at, INSERTED.closes_at,
             INSERTED.is_active, INSERTED.notes, INSERTED.created_by_user_id, INSERTED.created_at, INSERTED.updated_at
        INTO @out (id, name, school_year, opens_at, closes_at, is_active, notes, created_by_user_id, created_at, updated_at)
      VALUES (@name, @year, @opens, @closes, @notes, @userId);
      SELECT * FROM @out;`,
      {
        name: body.name,
        year: body.schoolYear,
        opens: body.opensAt,
        closes: body.closesAt,
        notes: body.notes ?? null,
        userId: req.auth!.userId
      }
    );
    const row = inserted.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "exception_window.created",
        entityType: "exception_window",
        entityId: row.id,
        after: { name: body.name, schoolYear: body.schoolYear, opensAt: body.opensAt, closesAt: body.closesAt, notes: body.notes ?? null },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for exception window create")
    );
    res.status(201).json({ exception: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/windows/exceptions/:id
// ---------------------------------------------------------------------------
exceptionWindowsRouter.patch("/:id", validateBody(updateSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as z.infer<typeof updateSchema>;
    const before = await loadException(id);

    const opens = body.opensAt ?? before.opens_at;
    const closes = body.closesAt ?? before.closes_at;
    if (closes <= opens) {
      throw new HttpError(422, "VALIDATION_FAILED", "The close date must be after the open date.");
    }

    const updated = await query<ExceptionWindowRow>(
      `
      UPDATE dbo.exception_windows
      SET name = @name, opens_at = @opens, closes_at = @closes, is_active = @active,
          notes = @notes, updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id
      `,
      {
        id,
        name: body.name ?? before.name,
        opens,
        closes,
        active: body.isActive === undefined ? (before.is_active ? 1 : 0) : body.isActive ? 1 : 0,
        notes: body.notes === undefined ? before.notes : body.notes
      }
    );
    const row = updated.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "exception_window.updated",
        entityType: "exception_window",
        entityId: id,
        before: toApi(before),
        after: toApi(row),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for exception window update")
    );
    res.json({ exception: toApi(row) });
  } catch (err) {
    next(err);
  }
});
