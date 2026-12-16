import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";

export const googleFormWebhooksRouter: Router = Router();

googleFormWebhooksRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

interface Row {
  id: number;
  name: string;
  base_url: string | null;
  form_key: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function toApi(row: Row) {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    formKey: row.form_key,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

const createSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  baseUrl: z.string().trim().max(500).nullable().optional(),
  formKey: z.string().trim().min(1, "Form key is required").max(60),
  isActive: z.boolean().optional()
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    baseUrl: z.string().trim().max(500).nullable().optional(),
    isActive: z.boolean().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// GET /api/google-form-webhooks — every registered Google Form webhook
googleFormWebhooksRouter.get("/", async (_req, res, next) => {
  try {
    const rows = await query<Row>(
      `SELECT id, name, base_url, form_key, is_active, created_at, updated_at
       FROM dbo.google_form_webhooks ORDER BY id ASC`
    );
    res.json({ webhooks: rows.recordset.map(toApi) });
  } catch (err) {
    next(err);
  }
});

// POST /api/google-form-webhooks — register a form
googleFormWebhooksRouter.post("/", validateBody(createSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createSchema>;
    const existing = await query<{ id: number }>(
      `SELECT id FROM dbo.google_form_webhooks WHERE form_key = @key`,
      { key: body.formKey }
    );
    if (existing.recordset[0]) {
      throw new HttpError(409, "FORM_KEY_IN_USE", "A Google Form webhook with that form key already exists.", {
        formKey: "That form key is already registered."
      });
    }
    const inserted = await query<Row>(
      `SET NOCOUNT ON;
       DECLARE @out TABLE (id INT);
       INSERT INTO dbo.google_form_webhooks (name, base_url, form_key, is_active)
       OUTPUT INSERTED.id INTO @out (id)
       VALUES (@name, @baseUrl, @formKey, @isActive);
       SELECT g.id, g.name, g.base_url, g.form_key, g.is_active, g.created_at, g.updated_at
       FROM dbo.google_form_webhooks g JOIN @out o ON o.id = g.id;`,
      {
        name: body.name,
        baseUrl: body.baseUrl ?? null,
        formKey: body.formKey,
        isActive: body.isActive === false ? 0 : 1
      }
    );
    const row = inserted.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "google_form_webhook.created",
        entityType: "google_form_webhook",
        entityId: row.id,
        after: toApi(row),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for google form webhook create")
    );
    res.status(201).json({ webhook: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/google-form-webhooks/:id — name, base URL, active toggle
googleFormWebhooksRouter.patch("/:id", validateBody(updateSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as z.infer<typeof updateSchema>;
    const before = (
      await query<Row>(
        `SELECT id, name, base_url, form_key, is_active, created_at, updated_at FROM dbo.google_form_webhooks WHERE id = @id`,
        { id }
      )
    ).recordset[0];
    if (!before) throw new HttpError(404, "NOT_FOUND", "Google Form webhook not found.");

    const sets: string[] = [];
    const params: Record<string, string | number | null> = { id };
    if (body.name !== undefined) {
      sets.push("name = @name");
      params["name"] = body.name;
    }
    if (body.baseUrl !== undefined) {
      sets.push("base_url = @baseUrl");
      params["baseUrl"] = body.baseUrl || null;
    }
    if (body.isActive !== undefined) {
      sets.push("is_active = @isActive");
      params["isActive"] = body.isActive ? 1 : 0;
    }
    sets.push("updated_at = SYSUTCDATETIME()");
    await query(`UPDATE dbo.google_form_webhooks SET ${sets.join(", ")} WHERE id = @id`, params);

    const after = (
      await query<Row>(
        `SELECT id, name, base_url, form_key, is_active, created_at, updated_at FROM dbo.google_form_webhooks WHERE id = @id`,
        { id }
      )
    ).recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "google_form_webhook.updated",
        entityType: "google_form_webhook",
        entityId: id,
        before: toApi(before),
        after: toApi(after),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for google form webhook update")
    );
    res.json({ webhook: toApi(after) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/google-form-webhooks/:id
googleFormWebhooksRouter.delete("/:id", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const before = (
      await query<Row>(
        `SELECT id, name, base_url, form_key, is_active, created_at, updated_at FROM dbo.google_form_webhooks WHERE id = @id`,
        { id }
      )
    ).recordset[0];
    if (!before) throw new HttpError(404, "NOT_FOUND", "Google Form webhook not found.");
    await query(`DELETE FROM dbo.google_form_webhooks WHERE id = @id`, { id });
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "google_form_webhook.deleted",
        entityType: "google_form_webhook",
        entityId: id,
        before: toApi(before),
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for google form webhook delete")
    );
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
