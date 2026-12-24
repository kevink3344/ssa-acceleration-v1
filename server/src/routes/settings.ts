import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { decryptSecret, encryptSecret } from "../auth/crypto.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { validateBody } from "../middleware/validate.js";
import { evaluateAutoApprove } from "../services/auto-approve.js";

export const settingsRouter: Router = Router();

/**
 * Admin-only settings, stored as key/value rows in dbo.settings.
 *
 * Each entry declares its default (usually from the environment, so an App
 * Service setting still works when the row is absent) and whether the value is
 * a secret that must be encrypted at rest and never returned.
 */
interface SettingDef {
  key: string;
  apiKey: string;
  type: "string" | "number" | "json" | "secret";
  envFallback: () => string;
  group: "student_id";
}

const SETTINGS: SettingDef[] = [
  {
    key: "student_id_webhook_url",
    apiKey: "studentIdWebhookUrl",
    type: "string",
    envFallback: () => env.STUDENT_ID_WEBHOOK_URL,
    group: "student_id"
  },
  {
    key: "student_id_timeout_ms",
    apiKey: "studentIdTimeoutMs",
    type: "number",
    envFallback: () => String(env.STUDENT_ID_TIMEOUT_MS),
    group: "student_id"
  },
  {
    key: "student_id_sample_payload",
    apiKey: "studentIdSamplePayload",
    type: "json",
    envFallback: () => env.STUDENT_ID_SAMPLE_PAYLOAD,
    group: "student_id"
  },
  {
    key: "student_id_auth_header",
    apiKey: "studentIdAuthHeader",
    type: "string",
    envFallback: () => env.STUDENT_ID_AUTH_HEADER,
    group: "student_id"
  },
  {
    key: "student_id_auth_value",
    apiKey: "studentIdAuthValue",
    type: "secret",
    envFallback: () => env.STUDENT_ID_AUTH_VALUE,
    group: "student_id"
  }
];

const DEFAULT_SAMPLE_PAYLOAD = '{"studentId":"4196783473"}';
const KEYS_SQL = SETTINGS.map((s) => `'${s.key}'`).join(", ");
const AUTO_APPROVE_KEYS_SQL = `'auto_approve_registrations', 'auto_approve_until'`;
const NAV_KEYS_SQL = `'nav_show_school_matching', 'nav_show_build_plan'`;
const TEST_MODE_KEYS_SQL = `'test_mode'`;

/**
 * Test mode: while on, new manual submissions are marked as test records
 * (`record_mode = 'test'`), which staff cannot see. Off by default.
 */
async function readTestMode(): Promise<boolean> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (${TEST_MODE_KEYS_SQL})`
  );
  return rows.recordset[0]?.setting_value === "1";
}

/** True when an administrator has switched test mode on (used by manual intake). */
export async function isTestModeEnabled(): Promise<boolean> {
  try {
    return await readTestMode();
  } catch (err) {
    logger.error({ err }, "Could not read the test mode setting");
    return false;
  }
}

/** Sidebar menu items an administrator can show or hide under Settings. */
export type NavToggleKey = "showSchoolMatching" | "showBuildPlan";

const NAV_TOGGLES: Array<{ apiKey: NavToggleKey; settingKey: string }> = [
  { apiKey: "showSchoolMatching", settingKey: "nav_show_school_matching" },
  { apiKey: "showBuildPlan", settingKey: "nav_show_build_plan" }
];

async function readNavToggles(): Promise<Record<NavToggleKey, boolean>> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (${NAV_KEYS_SQL})`
  );
  const map: Record<string, string | null> = {};
  for (const row of rows.recordset) map[row.setting_key] = row.setting_value;
  const result = {} as Record<NavToggleKey, boolean>;
  for (const toggle of NAV_TOGGLES) result[toggle.apiKey] = map[toggle.settingKey] === "1";
  return result;
}

function def(key: string): SettingDef {
  const found = SETTINGS.find((s) => s.key === key);
  if (!found) throw new Error(`Unknown setting ${key}`);
  return found;
}

async function readSettings(): Promise<Record<string, string | null>> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (${KEYS_SQL})`
  );
  const map: Record<string, string | null> = {};
  for (const s of SETTINGS) map[s.key] = null;
  for (const row of rows.recordset) map[row.setting_key] = row.setting_value;
  return map;
}

async function readAutoApprove(): Promise<{ enabled: boolean; until: string | null; active: boolean }> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (${AUTO_APPROVE_KEYS_SQL})`
  );
  const map: Record<string, string | null> = {};
  for (const row of rows.recordset) map[row.setting_key] = row.setting_value;
  return evaluateAutoApprove(map["auto_approve_registrations"], map["auto_approve_until"]);
}

/** Stored value when present, otherwise the environment fallback. */
function effective(key: string, map: Record<string, string | null>): string {
  const stored = map[key];
  return stored === null || stored === undefined ? def(key).envFallback() : stored;
}

function toApi(map: Record<string, string | null>) {
  const url = effective("student_id_webhook_url", map).trim();
  return {
    studentIdWebhookUrl: url,
    studentIdTimeoutMs: Number(effective("student_id_timeout_ms", map)) || 10000,
    studentIdSamplePayload: effective("student_id_sample_payload", map).trim() || DEFAULT_SAMPLE_PAYLOAD,
    studentIdAuthHeader: effective("student_id_auth_header", map),
    // Secrets are never returned — only whether one is stored.
    studentIdAuthValueSet: Boolean(effective("student_id_auth_value", map)),
    validationEnabled: Boolean(url)
  };
}

async function lastUpdated(): Promise<string | null> {
  const result = await query<{ updated_at: Date | null }>(
    `SELECT MAX(updated_at) AS updated_at FROM dbo.settings WHERE setting_key IN (${KEYS_SQL})`
  );
  const value = result.recordset[0]?.updated_at;
  return value ? value.toISOString() : null;
}

const updateSchema = z
  .object({
    studentIdWebhookUrl: z.string().trim().max(2000).optional(),
    studentIdTimeoutMs: z.coerce.number().int().min(1000).max(60000).optional(),
    studentIdSamplePayload: z
      .string()
      .trim()
      .max(2000)
      .refine((v) => {
        if (v === "") return true;
        try {
          const parsed: unknown = JSON.parse(v);
          return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
        } catch {
          return false;
        }
      }, 'Enter a JSON object, for example {"studentId":"4196783473"}')
      .optional(),
    studentIdAuthHeader: z.string().trim().max(100).optional(),
    studentIdAuthValue: z.string().max(2000).optional(),
    autoApproveRegistrations: z.boolean().optional(),
    showSchoolMatching: z.boolean().optional(),
    showBuildPlan: z.boolean().optional(),
    testMode: z.boolean().optional(),
    autoApproveUntil: z
      .string()
      .trim()
      .max(64)
      .nullable()
      .optional()
      .refine((v) => {
        if (v === null || v === undefined || v === "") return true;
        return !Number.isNaN(Date.parse(v));
      }, "Enter a valid date and time")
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

/**
 * PUBLIC: GET /api/settings/navigation
 *
 * Which optional sidebar menu items are switched on. The sidebar renders for
 * every signed-in user, so this read is public; it exposes only two booleans.
 */
settingsRouter.get("/navigation", async (_req, res, next) => {
  try {
    res.json({ navigation: await readNavToggles() });
  } catch (err) {
    next(err);
  }
});

settingsRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

// GET /api/settings — every admin setting, secrets redacted
settingsRouter.get("/", async (_req, res, next) => {
  try {
    const map = await readSettings();
    const autoApprove = await readAutoApprove();
    const navigation = await readNavToggles();
    const testMode = await readTestMode();
    res.json({
      settings: {
        ...toApi(map),
        autoApproveRegistrations: autoApprove.enabled,
        autoApproveUntil: autoApprove.until,
        autoApproveActive: autoApprove.active,
        ...navigation,
        testMode,
        updatedAt: await lastUpdated()
      }
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/settings/definitions — what the Settings screen renders
settingsRouter.get("/definitions", (_req, res) => {
  res.json({
    groups: [
      {
        key: "student_id",
        title: "Student ID webhook",
        description: "Outbound validation of a submitted Student ID against Infinite Campus.",
        fields: SETTINGS.map((s) => ({
          key: s.apiKey,
          settingKey: s.key,
          type: s.type,
          envFallback: s.type === "secret" ? "" : s.envFallback()
        }))
      }
    ]
  });
});

// GET /api/settings/:key — a single setting (used by section editors)
settingsRouter.get("/:key", async (req, res, next) => {
  try {
    const found = SETTINGS.find((s) => s.apiKey === req.params["key"]);
    if (!found) throw new HttpError(404, "UNKNOWN_SETTING", "No such setting.");
    const all = toApi(await readSettings()) as Record<string, unknown>;
    res.json({ setting: { key: found.apiKey, value: all[found.apiKey] } });
  } catch (err) {
    next(err);
  }
});

settingsRouter.put("/", validateBody(updateSchema), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof updateSchema>;
    const before = toApi(await readSettings());
    const beforeAuto = await readAutoApprove();
    const beforeNav = await readNavToggles();
    const beforeTestMode = await readTestMode();
    const userId = req.auth!.userId;

    if (body.studentIdWebhookUrl !== undefined) {
      await upsert("student_id_webhook_url", body.studentIdWebhookUrl || null, userId);
    }
    if (body.studentIdTimeoutMs !== undefined) {
      await upsert("student_id_timeout_ms", String(body.studentIdTimeoutMs), userId);
    }
    if (body.studentIdSamplePayload !== undefined) {
      await upsert("student_id_sample_payload", body.studentIdSamplePayload || null, userId);
    }
    if (body.studentIdAuthHeader !== undefined) {
      await upsert("student_id_auth_header", body.studentIdAuthHeader || null, userId);
    }
    if (body.studentIdAuthValue !== undefined) {
      const value = body.studentIdAuthValue.trim();
      await upsert("student_id_auth_value", value ? encryptSecret(value) : null, userId);
    }
    if (body.autoApproveRegistrations !== undefined) {
      await upsert("auto_approve_registrations", body.autoApproveRegistrations ? "1" : "0", userId);
    }
    if (body.autoApproveUntil !== undefined) {
      const value = body.autoApproveUntil ? new Date(body.autoApproveUntil).toISOString() : null;
      await upsert("auto_approve_until", value, userId);
    }
    for (const toggle of NAV_TOGGLES) {
      if (body[toggle.apiKey] !== undefined) {
        await upsert(toggle.settingKey, body[toggle.apiKey] ? "1" : "0", userId);
      }
    }
    if (body.testMode !== undefined) {
      await upsert("test_mode", body.testMode ? "1" : "0", userId);
    }

    const after = toApi(await readSettings());
    const afterAuto = await readAutoApprove();
    const afterNav = await readNavToggles();
    const afterTestMode = await readTestMode();
    await audit(
      {
        actorUserId: userId,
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
    if (body.autoApproveRegistrations !== undefined || body.autoApproveUntil !== undefined) {
      await audit(
        {
          actorUserId: userId,
          actorLabel: req.auth!.email,
          action: "settings.auto_approve_updated",
          entityType: "settings",
          entityId: "auto_approve_registrations",
          before: beforeAuto,
          after: afterAuto,
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for auto-approve settings update")
      );
    }
    if (body.showSchoolMatching !== undefined || body.showBuildPlan !== undefined) {
      await audit(
        {
          actorUserId: userId,
          actorLabel: req.auth!.email,
          action: "settings.navigation_updated",
          entityType: "settings",
          entityId: "navigation",
          before: beforeNav,
          after: afterNav,
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for navigation settings update")
      );
    }
    if (body.testMode !== undefined) {
      await audit(
        {
          actorUserId: userId,
          actorLabel: req.auth!.email,
          action: "settings.test_mode_updated",
          entityType: "settings",
          entityId: "test_mode",
          before: { testMode: beforeTestMode },
          after: { testMode: afterTestMode },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for test mode settings update")
      );
    }
    res.json({
      settings: {
        ...after,
        autoApproveRegistrations: afterAuto.enabled,
        autoApproveUntil: afterAuto.until,
        autoApproveActive: afterAuto.active,
        ...afterNav,
        testMode: afterTestMode,
        updatedAt: await lastUpdated()
      }
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/settings/student-id/test — send the saved sample payload
// ---------------------------------------------------------------------------
settingsRouter.post("/student-id/test", async (req, res, next) => {
  try {
    const map = await readSettings();
    const url = effective("student_id_webhook_url", map).trim();
    if (!url) {
      throw new HttpError(422, "NOT_CONFIGURED", "Add the Student ID validation URL first.");
    }
    const timeout = Number(effective("student_id_timeout_ms", map)) || 10000;
    const rawSample = effective("student_id_sample_payload", map).trim() || DEFAULT_SAMPLE_PAYLOAD;

    let sample: unknown;
    try {
      sample = JSON.parse(rawSample);
    } catch {
      throw new HttpError(422, "INVALID_SAMPLE", "The sample payload is not valid JSON.");
    }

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

/** The configured sample payload, used by the validation service and tests. */
export async function studentIdSamplePayload(): Promise<Record<string, unknown>> {
  const raw = effective("student_id_sample_payload", await readSettings()).trim() || DEFAULT_SAMPLE_PAYLOAD;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { studentId: "4196783473" };
  }
}

/** Decrypted auth value for the Student ID validation service. */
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

export const __settings = SETTINGS;
