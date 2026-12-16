import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";
import { studentIdSamplePayload } from "../routes/settings.js";
import { activeWebhooks, recordCheck, type WebhookConfig } from "./webhooks.js";
import { recordActivityEvent, studentIdCheckLabel } from "./activity.js";
import { notifySchoolStaff, notifySsStaff } from "./notifications.js";

export type CheckStatus = "verified" | "invalid" | "error";

export interface EndpointResult {
  webhookId: number;
  webhookName: string;
  status: CheckStatus;
  canvasId: string | null;
  latencyMs: number;
  error: string | null;
}

export interface StudentIdValidation {
  status: "verified" | "invalid" | "unverified" | "error" | "assumed";
  canvasId: string | null;
  error: string | null;
  latencyMs: number;
  results: EndpointResult[];
}

const DEFAULT_SAMPLE_PAYLOAD: Record<string, unknown> = { studentId: "4196783473" };

async function samplePayload(): Promise<Record<string, unknown>> {
  try {
    return await studentIdSamplePayload();
  } catch {
    return DEFAULT_SAMPLE_PAYLOAD;
  }
}

/**
 * Calls one endpoint.
 *
 * Contract (verified 2026-12-13): POST {"studentId":"<id>"} → 200
 * {"valid":"Yes"|"No","canvasId":"…"}. `valid` is a string; a missing
 * studentId returns 502, so anything other than a clean 200 with a Yes/No is an
 * error, never an invalid ID.
 */
export async function callEndpoint(
  hook: WebhookConfig,
  studentId: string,
  payload: Record<string, unknown> = DEFAULT_SAMPLE_PAYLOAD
): Promise<EndpointResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), hook.timeoutMs);
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (hook.authValue) headers[hook.authHeader || "Authorization"] = hook.authValue;

  const base = (result: Omit<EndpointResult, "webhookId" | "webhookName">): EndpointResult => ({
    webhookId: hook.id,
    webhookName: hook.name,
    ...result
  });

  try {
    const response = await fetch(hook.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...payload, studentId: String(studentId) }),
      signal: controller.signal
    });
    const latencyMs = Date.now() - started;
    const text = await response.text();

    if (!response.ok) {
      return base({ status: "error", canvasId: null, latencyMs, error: `HTTP ${response.status}` });
    }

    let parsed: { valid?: unknown; canvasId?: unknown; "canvasId:"?: unknown } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return base({ status: "error", canvasId: null, latencyMs, error: "Response was not JSON" });
    }

    const rawValid = String(parsed?.valid ?? "").trim().toLowerCase();
    // Tolerate the earlier "canvasId:" key in case the flow regresses.
    const canvasRaw = parsed?.canvasId ?? parsed?.["canvasId:"];
    const canvasId = canvasRaw === undefined || canvasRaw === null ? null : String(canvasRaw).trim() || null;

    if (rawValid === "yes" || rawValid === "true") {
      return base({ status: "verified", canvasId, latencyMs, error: null });
    }
    if (rawValid === "no" || rawValid === "false") {
      return base({ status: "invalid", canvasId, latencyMs, error: null });
    }
    return base({
      status: "error",
      canvasId,
      latencyMs,
      error: `Unexpected valid value: ${String(parsed?.valid)}`
    });
  } catch (err) {
    return base({
      status: "error",
      canvasId: null,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err)
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Merges endpoint answers (decision A): any Yes verifies, otherwise any No is
 * invalid, otherwise the call failed. Disagreements stay in `results` so they
 * can be shown rather than silently resolved.
 */
export function mergeResults(results: EndpointResult[]): Omit<StudentIdValidation, "results"> {
  if (results.length === 0) {
    return { status: "unverified", canvasId: null, error: null, latencyMs: 0 };
  }
  const latencyMs = Math.max(...results.map((r) => r.latencyMs));
  const verified = results.find((r) => r.status === "verified");
  if (verified) {
    return { status: "verified", canvasId: verified.canvasId, error: null, latencyMs };
  }
  const invalid = results.find((r) => r.status === "invalid");
  if (invalid) {
    return { status: "invalid", canvasId: invalid.canvasId, error: null, latencyMs };
  }
  const firstError = results.find((r) => r.error);
  return {
    status: "error",
    canvasId: null,
    error: firstError?.error ?? "All endpoints failed",
    latencyMs
  };
}

/** Calls every active endpoint in parallel. One failure never fails the rest. */
export async function validateStudentId(studentId: string): Promise<StudentIdValidation> {
  const hooks = await activeWebhooks();
  if (hooks.length === 0) {
    // No webhook is active: accept the ID as valid, but record that it was
    // not actually checked against real data.
    return {
      status: "assumed",
      canvasId: null,
      error: "No active Student ID webhook — ID accepted without validation.",
      latencyMs: 0,
      results: []
    };
  }
  const payload = await samplePayload();
  const settled = await Promise.allSettled(hooks.map((h) => callEndpoint(h, studentId, payload)));
  const results: EndpointResult[] = settled.map((outcome, index) => {
    const hook = hooks[index]!;
    if (outcome.status === "fulfilled") return outcome.value;
    return {
      webhookId: hook.id,
      webhookName: hook.name,
      status: "error",
      canvasId: null,
      latencyMs: 0,
      error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
    };
  });
  return { ...mergeResults(results), results };
}

/** Stores one row per endpoint so a disagreement stays visible. */
export async function recordChecks(submissionId: number, results: EndpointResult[]): Promise<void> {
  for (const result of results) {
    await query(
      `
      INSERT INTO dbo.student_id_checks (submission_id, webhook_id, webhook_name, status, canvas_id, latency_ms, error)
      VALUES (@submissionId, @webhookId, @webhookName, @status, @canvasId, @latencyMs, @error)
      `,
      {
        submissionId,
        webhookId: result.webhookId > 0 ? result.webhookId : null,
        webhookName: result.webhookName,
        status: result.status,
        canvasId: result.canvasId,
        latencyMs: result.latencyMs,
        error: result.error ? result.error.slice(0, 300) : null
      }
    ).catch((err) => logger.error({ err, submissionId }, "Could not record a Student ID check"));
  }
}

/**
 * Validates in the background so a slow endpoint never delays intake. One
 * retry for the endpoints that errored, then the submission keeps the merged
 * result and every endpoint's answer.
 */
export function validateInBackground(submissionId: number, studentId: string): void {
  void (async () => {
    let validation = await validateStudentId(studentId);
    const errored = validation.results.filter((r) => r.status === "error");
    if (errored.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const hooks = (await activeWebhooks()).filter((h) => errored.some((e) => e.webhookId === h.id));
      const payload = await samplePayload();
      const retried = await Promise.allSettled(hooks.map((h) => callEndpoint(h, studentId, payload)));
      const retryResults = retried
        .filter((o): o is PromiseFulfilledResult<EndpointResult> => o.status === "fulfilled")
        .map((o) => o.value);
      const merged = validation.results.map((r) => retryResults.find((n) => n.webhookId === r.webhookId) ?? r);
      validation = { ...mergeResults(merged), results: merged };
    }

    await recordChecks(submissionId, validation.results);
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
        status: validation.status,
        canvasId: validation.canvasId,
        error: validation.error ? validation.error.slice(0, 300) : null
      }
    ).catch((err) => logger.error({ err, submissionId }, "Could not store Student ID validation result"));

    await recordActivityEvent({
      submissionId,
      eventType: "student_id_checked",
      body: studentIdCheckLabel(
        validation.status,
        validation.results.map((r) => r.webhookName)
      )
    });

    await notifyStudentIdResult(submissionId, validation.status, validation.error);
  })();
}

/** Tells staff when a Student ID check comes back invalid or errored. */
export async function notifyStudentIdResult(
  submissionId: number,
  status: string,
  error: string | null
): Promise<void> {
  if (status !== "invalid" && status !== "error") return;
  const row = (
    await query<{ school_id: number | null; public_id: string; student_id: string }>(
      `SELECT school_id, public_id, student_id FROM dbo.submissions WHERE id = @id`,
      { id: submissionId }
    )
  ).recordset[0];
  if (!row) return;
  const input = {
    type: status === "invalid" ? ("student_id_invalid" as const) : ("student_id_error" as const),
    title: status === "invalid" ? "Student ID not found" : "Student ID check failed",
    body:
      status === "invalid"
        ? `Student ID ${row.student_id} for ${row.public_id} was not found.`
        : `Student ID check for ${row.public_id} failed${error ? `: ${error}` : ""}.`,
    linkPath: `/submissions?submissionId=${submissionId}`,
    submissionId
  };
  await notifySchoolStaff(row.school_id, input);
  if (status === "error") await notifySsStaff(input);
}

export { recordCheck };
