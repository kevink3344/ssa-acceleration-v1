import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";
import { decryptSecret } from "../auth/crypto.js";
import { studentIdSamplePayload } from "../routes/settings.js";

export interface StudentIdValidation {
  status: "verified" | "invalid" | "unverified" | "error";
  canvasId: string | null;
  error: string | null;
  latencyMs: number;
}

interface ValidationConfig {
  url: string;
  timeoutMs: number;
  authHeader: string | null;
  authValue: string | null;
  samplePayload: Record<string, unknown>;
}

async function readConfig(): Promise<ValidationConfig> {
  const rows = await query<{ setting_key: string; setting_value: string | null }>(
    `SELECT setting_key, setting_value FROM dbo.settings
     WHERE setting_key IN ('student_id_webhook_url','student_id_timeout_ms','student_id_auth_header','student_id_auth_value')`
  );
  const map: Record<string, string | null> = {};
  for (const row of rows.recordset) map[row.setting_key] = row.setting_value;

  let authValue: string | null = null;
  const stored = map["student_id_auth_value"];
  if (stored) {
    try {
      authValue = decryptSecret(stored);
    } catch (err) {
      logger.error({ err }, "Could not decrypt student_id_auth_value");
    }
  }
  if (!authValue && env.STUDENT_ID_AUTH_VALUE) authValue = env.STUDENT_ID_AUTH_VALUE;

  return {
    url: (map["student_id_webhook_url"] ?? env.STUDENT_ID_WEBHOOK_URL ?? "").trim(),
    timeoutMs: Number(map["student_id_timeout_ms"] ?? env.STUDENT_ID_TIMEOUT_MS),
    authHeader: (map["student_id_auth_header"] ?? env.STUDENT_ID_AUTH_HEADER ?? "").trim() || null,
    authValue,
    samplePayload: await studentIdSamplePayload()
  };
}

/**
 * Calls the SIS validation flow.
 *
 * Contract (verified 2026-12-13): POST {"studentId":"<id>"} → 200
 * {"valid":"Yes"|"No","canvasId":"…"}. `valid` is a string; a missing
 * studentId returns 502, so anything other than a clean 200 with a Yes/No is
 * an error, never an invalid ID.
 */
export async function validateStudentId(studentId: string): Promise<StudentIdValidation> {
  const config = await readConfig();
  if (!config.url) {
    return { status: "unverified", canvasId: null, error: null, latencyMs: 0 };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (config.authHeader && config.authValue) headers[config.authHeader] = config.authValue;

  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...config.samplePayload, studentId: String(studentId) }),
      signal: controller.signal
    });
    const latencyMs = Date.now() - started;
    const text = await response.text();

    if (!response.ok) {
      return { status: "error", canvasId: null, error: `HTTP ${response.status}`, latencyMs };
    }

    let parsed: { valid?: unknown; canvasId?: unknown; "canvasId:"?: unknown } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { status: "error", canvasId: null, error: "Response was not JSON", latencyMs };
    }

    const rawValid = String(parsed?.valid ?? "").trim().toLowerCase();
    // Tolerate the earlier "canvasId:" key in case the flow regresses.
    const canvasRaw = parsed?.canvasId ?? parsed?.["canvasId:"];
    const canvasId = canvasRaw === undefined || canvasRaw === null ? null : String(canvasRaw).trim() || null;

    if (rawValid === "yes" || rawValid === "true") {
      return { status: "verified", canvasId, error: null, latencyMs };
    }
    if (rawValid === "no" || rawValid === "false") {
      return { status: "invalid", canvasId, error: null, latencyMs };
    }
    return { status: "error", canvasId, error: `Unexpected valid value: ${String(parsed?.valid)}`, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    return { status: "error", canvasId: null, error: message, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validates in the background so a slow SIS never delays intake. One retry,
 * then the submission keeps whatever status the last attempt produced.
 */
export function validateInBackground(submissionId: number, studentId: string): void {
  void (async () => {
    let result = await validateStudentId(studentId);
    if (result.status === "error") {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      result = await validateStudentId(studentId);
    }
    await query(
      `
      UPDATE dbo.submissions
      SET student_id_verified = @status,
          student_canvas_id = @canvasId,
          student_id_checked_at = SYSUTCDATETIME(),
          student_id_check_error = @error,
          updated_at = SYSUTCDATETIME()
      WHERE id = @id
      `,
      {
        id: submissionId,
        status: result.status,
        canvasId: result.canvasId,
        error: result.error ? result.error.slice(0, 300) : null
      }
    ).catch((err) => logger.error({ err, submissionId }, "Could not store Student ID validation result"));
  })();
}
