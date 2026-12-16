import { Router } from "express";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam, validateBody } from "../middleware/validate.js";
import { callEndpoint } from "../services/student-id.js";
import {
  createWebhookSchema,
  encryptAuthValue,
  recordCheck,
  toApi,
  updateWebhookSchema,
  type WebhookConfig,
  type WebhookRow
} from "../services/webhooks.js";
import { studentIdSamplePayload } from "./settings.js";

export const webhooksRouter: Router = Router();

webhooksRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

async function loadWebhook(id: number): Promise<WebhookRow> {
  const result = await query<WebhookRow>("SELECT * FROM dbo.student_id_webhooks WHERE id = @id", { id });
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Webhook not found.");
  return row;
}

async function toConfig(row: WebhookRow): Promise<WebhookConfig> {
  const { activeWebhooks } = await import("../services/webhooks.js");
  const all = await activeWebhooks();
  const active = all.find((h) => h.id === row.id);
  if (active) return active;
  // Inactive rows are not in activeWebhooks(); build the config directly.
  const { decryptSecret } = await import("../auth/crypto.js");
  let authValue: string | null = null;
  if (row.auth_value_enc) {
    try {
      authValue = decryptSecret(row.auth_value_enc);
    } catch (err) {
      logger.error({ err }, "Could not decrypt webhook auth value");
    }
  }
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    timeoutMs: row.timeout_ms,
    authHeader: row.auth_header,
    authValue
  };
}

// GET /api/settings/student-id-webhooks
webhooksRouter.get("/", async (_req, res, next) => {
  try {
    const rows = await query<WebhookRow>(
      "SELECT * FROM dbo.student_id_webhooks ORDER BY sort_order, id"
    );
    const webhooks = rows.recordset.map(toApi);
    res.json({
      webhooks,
      activeCount: webhooks.filter((w) => w.isActive).length
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/settings/student-id-webhooks
webhooksRouter.post("/", validateBody(createWebhookSchema), async (req, res, next) => {
  try {
    const body = req.body as {
      name: string;
      url: string;
      timeoutMs: number;
      authHeader?: string;
      authValue?: string;
      isActive?: boolean;
    };
    const duplicate = await query<{ id: number }>(
      "SELECT id FROM dbo.student_id_webhooks WHERE name = @name",
      { name: body.name }
    );
    if (duplicate.recordset.length > 0) {
      throw new HttpError(409, "NAME_IN_USE", "A webhook with that name already exists.", {
        name: "A webhook with that name already exists."
      });
    }
    const order = await query<{ next: number }>(
      "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM dbo.student_id_webhooks"
    );
    const result = await query<WebhookRow>(
      `
      SET NOCOUNT ON;
      DECLARE @out TABLE (id INT);
      INSERT INTO dbo.student_id_webhooks (name, url, timeout_ms, auth_header, auth_value_enc, is_active, sort_order)
      OUTPUT INSERTED.id INTO @out (id)
      VALUES (@name, @url, @timeout, @authHeader, @authValue, @isActive, @sortOrder);
      SELECT * FROM dbo.student_id_webhooks WHERE id = (SELECT id FROM @out);
      `,
      {
        name: body.name,
        url: body.url,
        timeout: body.timeoutMs,
        authHeader: body.authHeader || null,
        authValue: encryptAuthValue(body.authValue),
        isActive: body.isActive !== false,
        sortOrder: order.recordset[0]?.next ?? 0
      }
    );
    const row = result.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "student_id_webhook.created",
        entityType: "student_id_webhook",
        entityId: row.id,
        after: { name: row.name, url: row.url, isActive: row.is_active },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for webhook create")
    );
    res.status(201).json({ webhook: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/settings/student-id-webhooks/:id — includes the active toggle
webhooksRouter.patch("/:id", validateBody(updateWebhookSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as {
      name?: string;
      url?: string;
      timeoutMs?: number;
      authHeader?: string | null;
      authValue?: string | null;
      isActive?: boolean;
      sortOrder?: number;
    };
    const before = await loadWebhook(id);

    if (body.name && body.name !== before.name) {
      const duplicate = await query<{ id: number }>(
        "SELECT id FROM dbo.student_id_webhooks WHERE name = @name AND id <> @id",
        { name: body.name, id }
      );
      if (duplicate.recordset.length > 0) {
        throw new HttpError(409, "NAME_IN_USE", "A webhook with that name already exists.", {
          name: "A webhook with that name already exists."
        });
      }
    }

    const sets: string[] = [];
    const params: Record<string, string | number | boolean | null> = { id };
    if (body.name !== undefined) {
      sets.push("name = @name");
      params["name"] = body.name;
    }
    if (body.url !== undefined) {
      sets.push("url = @url");
      params["url"] = body.url;
      // A changed URL invalidates the previous check result.
      sets.push("last_check_ok = NULL", "last_check_status = NULL", "last_check_ms = NULL", "last_checked_at = NULL");
    }
    if (body.timeoutMs !== undefined) {
      sets.push("timeout_ms = @timeout");
      params["timeout"] = body.timeoutMs;
    }
    if (body.authHeader !== undefined) {
      sets.push("auth_header = @authHeader");
      params["authHeader"] = body.authHeader || null;
    }
    if (body.authValue !== undefined) {
      sets.push("auth_value_enc = @authValue");
      params["authValue"] = encryptAuthValue(body.authValue);
    }
    if (body.isActive !== undefined) {
      sets.push("is_active = @isActive");
      params["isActive"] = body.isActive;
    }
    if (body.sortOrder !== undefined) {
      sets.push("sort_order = @sortOrder");
      params["sortOrder"] = body.sortOrder;
    }
    sets.push("updated_at = SYSUTCDATETIME()");

    const updated = await query<WebhookRow>(
      `
      SET NOCOUNT ON;
      UPDATE dbo.student_id_webhooks SET ${sets.join(", ")} WHERE id = @id;
      SELECT * FROM dbo.student_id_webhooks WHERE id = @id;
      `,
      params
    );
    const row = updated.recordset[0]!;
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "student_id_webhook.updated",
        entityType: "student_id_webhook",
        entityId: id,
        before: { name: before.name, url: before.url, isActive: before.is_active },
        after: { name: row.name, url: row.url, isActive: row.is_active },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for webhook update")
    );
    res.json({ webhook: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/settings/student-id-webhooks/:id
webhooksRouter.delete("/:id", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const before = await loadWebhook(id);
    await query("DELETE FROM dbo.student_id_webhooks WHERE id = @id", { id });
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "student_id_webhook.deleted",
        entityType: "student_id_webhook",
        entityId: id,
        before: { name: before.name, url: before.url },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for webhook delete")
    );
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// POST /api/settings/student-id-webhooks/:id/test
webhooksRouter.post("/:id/test", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const row = await loadWebhook(id);
    const config = await toConfig(row);
    const payload = await studentIdSamplePayload();
    const started = Date.now();
    const result = await callEndpoint(config, String(payload["studentId"] ?? "4196783473"), payload);
    await recordCheck(id, { ok: result.status !== "error", status: result.status === "error" ? 0 : 200, latencyMs: Date.now() - started });
    res.json({
      webhook: toApi(await loadWebhook(id)),
      result,
      request: { ...payload, studentId: String(payload["studentId"] ?? "4196783473") }
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/settings/student-id-webhooks/test-all — every active endpoint
webhooksRouter.post("/test-all", async (req, res, next) => {
  try {
    const rows = await query<WebhookRow>(
      "SELECT * FROM dbo.student_id_webhooks WHERE is_active = 1 ORDER BY sort_order, id"
    );
    const payload = await studentIdSamplePayload();
    const results = [];
    for (const row of rows.recordset) {
      const config = await toConfig(row);
      const started = Date.now();
      const result = await callEndpoint(config, String(payload["studentId"] ?? "4196783473"), payload);
      await recordCheck(row.id, {
        ok: result.status !== "error",
        status: result.status === "error" ? 0 : 200,
        latencyMs: Date.now() - started
      });
      results.push({ ...result, webhookId: row.id, name: row.name });
    }
    res.json({ results, activeCount: rows.recordset.length });
  } catch (err) {
    next(err);
  }
});
