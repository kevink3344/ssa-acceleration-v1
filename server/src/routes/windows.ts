import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { getPool, query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";
import {
  springLabel,
  windowRangeStatus,
  type WindowRangeRow
} from "../services/windows.js";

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

function rangeToApi(r: WindowRangeRow) {
  return {
    id: r.id,
    name: r.name,
    calendarTypes: r.calendar_types
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    opensAt: r.opens_at.toISOString(),
    closesAt: r.closes_at.toISOString(),
    isActive: r.is_active
  };
}

function toApi(row: WindowRow, ranges: WindowRangeRow[], now = new Date()) {
  const standard = ranges.find((r) => /standard/i.test(r.name));
  const track4 = ranges.find((r) => /track\s*4/i.test(r.name));
  return {
    id: row.id,
    schoolYear: row.school_year,
    label: springLabel(row.school_year),
    // Derived from the ranges for older clients; the ranges are the source of truth.
    standardOpens: standard ? standard.opens_at.toISOString() : row.standard_opens.toISOString(),
    standardCloses: standard ? standard.closes_at.toISOString() : row.standard_closes.toISOString(),
    track4Opens: track4 ? track4.opens_at.toISOString() : row.track4_opens.toISOString(),
    track4Closes: track4 ? track4.closes_at.toISOString() : row.track4_closes.toISOString(),
    isActive: row.is_active,
    status: windowRangeStatus(ranges, now),
    notes: row.notes,
    updatedAt: row.updated_at.toISOString(),
    ranges: ranges.map(rangeToApi)
  };
}

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time")
  .transform((v) => new Date(v));

const rangeInputSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(80),
    calendarTypes: z.array(z.string().trim().min(1)).min(1, "Pick at least one calendar type"),
    opensAt: isoDate,
    closesAt: isoDate
  })
  .refine((v) => v.closesAt > v.opensAt, {
    message: "The close date must be after the open date",
    path: ["closesAt"]
  });

const windowBodySchema = z.object({
  schoolYear: z.string().regex(/^\d{4}-\d{4}$/, "Use the format 2027-2028"),
  notes: z.string().trim().max(500).optional(),
  ranges: z.array(rangeInputSchema).min(1, "Add at least one window")
});

const updateWindowSchema = z
  .object({
    notes: z.string().trim().max(500).nullable().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

const rangeUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(80).optional(),
    calendarTypes: z.array(z.string().trim().min(1)).min(1).optional(),
    opensAt: isoDate.optional(),
    closesAt: isoDate.optional(),
    isActive: z.boolean().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

async function loadWindow(id: number): Promise<WindowRow> {
  const result = await query<WindowRow>("SELECT * FROM dbo.submission_windows WHERE id = @id", { id });
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "School year not found.");
  return row;
}

async function loadRanges(windowId: number): Promise<WindowRangeRow[]> {
  const result = await query<WindowRangeRow>(
    `SELECT id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active
     FROM dbo.submission_window_ranges WHERE window_id = @id ORDER BY is_active DESC, opens_at ASC, id ASC`,
    { id: windowId }
  );
  return result.recordset;
}

async function loadRange(rangeId: number): Promise<WindowRangeRow> {
  const result = await query<WindowRangeRow>(
    `SELECT id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active
     FROM dbo.submission_window_ranges WHERE id = @id`,
    { id: rangeId }
  );
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Window range not found.");
  return row;
}

function joinCalendarTypes(types: string[]): string {
  return types.map((t) => t.trim()).filter(Boolean).join(",");
}

windowsRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/windows — every year with its ranges, newest first
// ---------------------------------------------------------------------------
windowsRouter.get("/", async (_req, res, next) => {
  try {
    const rows = await query<WindowRow>(
      `SELECT * FROM dbo.submission_windows ORDER BY is_active DESC, school_year DESC`
    );
    const allRanges = await query<WindowRangeRow>(
      `SELECT id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active
       FROM dbo.submission_window_ranges ORDER BY is_active DESC, opens_at ASC, id ASC`
    );
    const byWindow = new Map<number, WindowRangeRow[]>();
    for (const r of allRanges.recordset) {
      const list = byWindow.get(r.window_id) ?? [];
      list.push(r);
      byWindow.set(r.window_id, list);
    }
    const now = new Date();
    const windows = rows.recordset.map((r) => toApi(r, byWindow.get(r.id) ?? [], now));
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
// POST /api/windows — add a school year with its window ranges
// ---------------------------------------------------------------------------
windowsRouter.post("/", requireRole("ssa_admin", "ssa_staff"), validateBody(windowBodySchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof windowBodySchema>;
    const existing = await query<{ id: number }>(
      "SELECT id FROM dbo.submission_windows WHERE school_year = @year",
      { year: body.schoolYear }
    );
    if (existing.recordset.length > 0) {
      throw new HttpError(409, "YEAR_EXISTS", "That school year already has windows.");
    }

    // The legacy NOT NULL columns are filled from the first standard/track4
    // range (or the first range) so older code keeps working during rollout.
    const standard = body.ranges.find((r) => /standard/i.test(r.name)) ?? body.ranges[0]!;
    const track4 = body.ranges.find((r) => /track\s*4/i.test(r.name)) ?? standard;

    const pool = await getPool();
    const tx = pool.transaction();
    await tx.begin();
    let windowId: number | undefined;
    try {
      const inserted = await tx
        .request()
        .input("year", body.schoolYear)
        .input("so", standard.opensAt)
        .input("sc", standard.closesAt)
        .input("to", track4.opensAt)
        .input("tc", track4.closesAt)
        .input("notes", body.notes ?? null)
        .input("userId", req.auth!.userId)
        .query<{ id: number }>(
          `
          SET NOCOUNT ON;
          DECLARE @out TABLE (id INT);
          INSERT INTO dbo.submission_windows
            (school_year, standard_opens, standard_closes, track4_opens, track4_closes, notes, updated_by_user_id)
          OUTPUT INSERTED.id INTO @out (id)
          VALUES (@year, @so, @sc, @to, @tc, @notes, @userId);
          SELECT id FROM @out;`
        );
      windowId = inserted.recordset[0]?.id;
      if (!windowId) throw new Error("Window insert returned no id");
      for (const r of body.ranges) {
        await tx
          .request()
          .input("windowId", windowId)
          .input("year", body.schoolYear)
          .input("name", r.name)
          .input("types", joinCalendarTypes(r.calendarTypes))
          .input("opens", r.opensAt)
          .input("closes", r.closesAt)
          .query(
            `INSERT INTO dbo.submission_window_ranges
               (window_id, school_year, name, calendar_types, opens_at, closes_at)
             VALUES (@windowId, @year, @name, @types, @opens, @closes)`
          );
      }
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }

    const row = await loadWindow(windowId);
    const ranges = await loadRanges(windowId);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "window.created",
        entityType: "submission_window",
        entityId: row.id,
        after: { schoolYear: body.schoolYear, notes: body.notes ?? null, ranges: body.ranges },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for window create")
    );
    res.status(201).json({ window: toApi(row, ranges) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/windows/:id — edit the year's notes (ranges have their own routes)
// ---------------------------------------------------------------------------
windowsRouter.patch("/:id", requireRole("ssa_admin", "ssa_staff"), validateBody(updateWindowSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as z.infer<typeof updateWindowSchema>;
    const before = await loadWindow(id);
    const beforeRanges = await loadRanges(id);

    const updated = await query<WindowRow>(
      `
      UPDATE dbo.submission_windows
      SET notes = @notes, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id
      `,
      {
        id,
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
        before: toApi(before, beforeRanges),
        after: toApi(row, beforeRanges),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for window update")
    );
    res.json({ window: toApi(row, beforeRanges) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/windows/:id/ranges — add a window range to a year
// ---------------------------------------------------------------------------
windowsRouter.post(
  "/:id/ranges",
  requireRole("ssa_admin", "ssa_staff"),
  validateBody(rangeInputSchema),
  async (req, res, next) => {
    try {
      const id = parseIdParam(req);
      const body = req.body as z.infer<typeof rangeInputSchema>;
      const year = await loadWindow(id);
      const inserted = await query<WindowRangeRow>(
        `
        SET NOCOUNT ON;
        DECLARE @out TABLE (id INT, window_id INT, school_year NVARCHAR(9), name NVARCHAR(80),
          calendar_types NVARCHAR(400), opens_at DATETIME2(3), closes_at DATETIME2(3), is_active BIT);
        INSERT INTO dbo.submission_window_ranges (window_id, school_year, name, calendar_types, opens_at, closes_at)
        OUTPUT INSERTED.id, INSERTED.window_id, INSERTED.school_year, INSERTED.name, INSERTED.calendar_types,
               INSERTED.opens_at, INSERTED.closes_at, INSERTED.is_active
          INTO @out (id, window_id, school_year, name, calendar_types, opens_at, closes_at, is_active)
        VALUES (@windowId, @year, @name, @types, @opens, @closes);
        SELECT * FROM @out;`,
        {
          windowId: id,
          year: year.school_year,
          name: body.name,
          types: joinCalendarTypes(body.calendarTypes),
          opens: body.opensAt,
          closes: body.closesAt
        }
      );
      const row = inserted.recordset[0]!;
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "window_range.created",
          entityType: "submission_window_range",
          entityId: row.id,
          after: { windowId: id, ...body },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for window range create")
      );
      res.status(201).json({ range: rangeToApi(row) });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// PATCH /api/windows/ranges/:rangeId — edit a window range
// ---------------------------------------------------------------------------
windowsRouter.patch(
  "/ranges/:rangeId",
  requireRole("ssa_admin", "ssa_staff"),
  validateBody(rangeUpdateSchema),
  async (req, res, next) => {
    try {
      const rangeId = parseIdParam(req, "rangeId");
      const body = req.body as z.infer<typeof rangeUpdateSchema>;
      const before = await loadRange(rangeId);

      const opens = body.opensAt ?? before.opens_at;
      const closes = body.closesAt ?? before.closes_at;
      if (closes <= opens) {
        throw new HttpError(422, "VALIDATION_FAILED", "The close date must be after the open date.");
      }

      const updated = await query<WindowRangeRow>(
        `
        UPDATE dbo.submission_window_ranges
        SET name = @name, calendar_types = @types, opens_at = @opens, closes_at = @closes,
            is_active = @active, updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.*
        WHERE id = @id
        `,
        {
          id: rangeId,
          name: body.name ?? before.name,
          types: body.calendarTypes ? joinCalendarTypes(body.calendarTypes) : before.calendar_types,
          opens,
          closes,
          active: body.isActive === undefined ? (before.is_active ? 1 : 0) : body.isActive ? 1 : 0
        }
      );
      const row = updated.recordset[0]!;
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "window_range.updated",
          entityType: "submission_window_range",
          entityId: rangeId,
          before: rangeToApi(before),
          after: rangeToApi(row),
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for window range update")
      );
      res.json({ range: rangeToApi(row) });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// DELETE /api/windows/ranges/:rangeId — remove a window range
// ---------------------------------------------------------------------------
windowsRouter.delete(
  "/ranges/:rangeId",
  requireRole("ssa_admin", "ssa_staff"),
  async (req, res, next) => {
    try {
      const rangeId = parseIdParam(req, "rangeId");
      const before = await loadRange(rangeId);
      const count = await query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM dbo.submission_window_ranges WHERE window_id = @id",
        { id: before.window_id }
      );
      if ((count.recordset[0]?.n ?? 0) <= 1) {
        throw new HttpError(409, "LAST_RANGE", "A school year must keep at least one window.");
      }
      await query("DELETE FROM dbo.submission_window_ranges WHERE id = @id", { id: rangeId });
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "window_range.deleted",
          entityType: "submission_window_range",
          entityId: rangeId,
          before: rangeToApi(before),
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for window range delete")
      );
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// POST /api/windows/:id/activate — exactly one active year
// ---------------------------------------------------------------------------
windowsRouter.post("/:id/activate", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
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
    const ranges = await loadRanges(id);
    res.json({ window: toApi(refreshed, ranges) });
  } catch (err) {
    next(err);
  }
});
