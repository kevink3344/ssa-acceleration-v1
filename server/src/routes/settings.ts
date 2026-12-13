import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { decryptSecret, encryptSecret } from "../auth/crypto.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";

export const settingsRouter: Router = Router();

/** Settings the API exposes. Secrets are never returned in plaintext. */
const KNOWN_SETTINGS = [
  "student_id_webhook_url",
  "student_id_auth_header",
  "student_id_auth_value",
  "student_id_timeout_ms"
] as const;

const SECRET_KEYS = new Set(["student_id_auth_value"]);

async function readSettings(): Promise<Record<string, string | null>> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (${KNOWN_SETTINGS.map(
      (k) => `'${k}'`
    ).join(", ")})`
  );
  const map: Record<string, string | null> = {};
  for (const key of KNOWN_SETTINGS) map[key] = null;
  for (const row of rows.recordset) map[row.setting_key] = row.setting_value;
  return map;
}

function toApi(map: Record<string, string | null>) {
  const secret = map["student_id_auth_value"];
  return {
    studentIdWebhookUrl: map["student_id_webhook_url"] ?? env.STUDENT_ID_WEBHOOK_URL ?? "",
    studentIdAuthHeader: map["student_id_auth_header"] ?? env.STUDENT_ID_AUTH_HEADER ?? "",
    studentIdAuthValueSet: Boolean(secret || env.STUDENT_ID_AUTH_VALUE),
    studentIdTimeoutMs: Number(map["student_id_timeout_ms"] ?? env.STUDENT_ID_TIMEOUT_MS),
    // Surfaced so the UI can warn when the endpoint is not configured.
    validationEnabled: Boolean((map["student_id_webhook_url"] ?? env.STUDENT_ID_WEBHOOK_URL ?? "").trim())
  };
}

const updateSchema = z
  .object({
    studentIdWebhookUrl: z.string().trim().max(2000).optional(),
    studentIdAuthHeader: z.string().trim().max(100).optional(),
    studentIdAuthValue: z.string().max(2000).optional(),
    studentIdTimeoutMs: z.coerce.number().int().min(1000).max(60000).optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

async function upsert(key: string, value: string | null, userId: number): Promise<void> {
  await query(
    `
    MERGE dbo.settings AS t
    USING (SELECT @key AS setting_key) AS s ON t.setting_key = s.setting_key
    WHEN MATCHED THEN UPDATE SET setting_value = @value, updated_by_user_id = @userId, updated_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (setting_key, setting_value, updated_by_user_id) VALUES (@key, @value, @userId);
    `,
    { key, value, userId }
  );
}

settingsRouter.use(requireAuth, requireRole("ssa_admin"));

settingsRouter.get("/", async (_req, res, next) => {
  try {
    res.json({ settings: toApi(await readSettings()) });
  } catch (err) {
    next(err);
  }
});

settingsRouter.put("/", validateBody(updateSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof updateSchema>;
    const before = toApi(await readSettings());

    if (body.studentIdWebhookUrl !== undefined) {
      await upsert("student_id_webhook_url", body.studentIdWebhookUrl || null, req.auth!.userId);
    }
    if (body.studentIdAuthHeader !== undefined) {
      await upsert("student_id_auth_header", body.studentIdAuthHeader || null, req.auth!.userId);
    }
    if (body.studentIdAuthValue !== undefined) {
      const value = body.studentIdAuthValue.trim();
      await upsert(
        "student_id_auth_value",
        value ? encryptSecret(value) : null,
        req.auth!.userId
      );
    }
    if (body.studentIdTimeoutMs !== undefined) {
      await upsert("student_id_timeout_ms", String(body.studentIdTimeoutMs), req.auth!.userId);
    }

    const after = toApi(await readSettings());
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "settings.updated",
        entityType: "settings",
        entityId: "student_id",
        before,
        after,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for settings update")
    );
    res.json({ settings: after });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/settings/student-id/test — send the sample payload and report back
// ---------------------------------------------------------------------------
settingsRouter.post("/student-id/test", async (req, res, next) => {
  try {
    const map = await readSettings();
    const url = (map["student_id_webhook_url"] ?? env.STUDENT_ID_WEBHOOK_URL ?? "").trim();
    if (!url) {
      res.status(422).json({
        error: { code: "NOT_CONFIGURED", message: "Add the Student ID validation URL first." }
      });
      return;
    }
    const timeout = Number(map["student_id_timeout_ms"] ?? env.STUDENT_ID_TIMEOUT_MS);
    const sample = { studentId: "4196783473" };
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(sample),
        signal: controller.signal
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      res.json({
        ok: response.ok,
        status: response.status,
        latencyMs: Date.now() - started,
        request: sample,
        response: parsed ?? text.slice(0, 500)
      });
    } catch (err) {
      res.json({
        ok: false,
        status: 0,
        latencyMs: Date.now() - started,
        request: sample,
        error: err instanceof Error ? err.message : String(err)
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    next(err);
  }
});

// Exposed for the Student ID validation service in Phase 2.
export async function studentIdAuthValue(): Promise<string | null> {
  const map = await readSettings();
  const stored = map["student_id_auth_value"];
  if (stored) {
    try {
      return decryptSecret(stored);
    } catch (err) {
      logger.error({ err }, "Could not decrypt student_id_auth_value");
      return null;
    }
  }
  return env.STUDENT_ID_AUTH_VALUE || null;
}

export const __secretKeys = SECRET_KEYS;
