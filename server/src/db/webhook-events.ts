import { createHash } from "node:crypto";
import { query } from "./pool.js";
import { logger } from "../config/logger.js";

export type WebhookEventStatus = "succeeded" | "failed";
export type WebhookAuthResult = "ok" | "invalid" | "missing";
export type WebhookEventOrigin = "form" | "api" | "test" | "replay" | "unknown";

export interface WebhookEventRow {
  id: number;
  source: string;
  origin: WebhookEventOrigin;
  received_at: Date;
  remote_ip: string | null;
  user_agent: string | null;
  auth_result: string;
  status: WebhookEventStatus;
  http_status: number;
  error_code: string | null;
  error: string | null;
  form_id: number | null;
  submission_id: number | null;
  public_id: string | null;
  payload_raw: string | null;
  payload_bytes: number | null;
  payload_hash: string | null;
  replay_of: number | null;
  replayed_by: number | null;
}

export interface WebhookEventInsert {
  source?: string;
  origin?: WebhookEventOrigin;
  remoteIp?: string | null;
  userAgent?: string | null;
  authResult: WebhookAuthResult;
  status: WebhookEventStatus;
  httpStatus: number;
  errorCode?: string | null;
  error?: string | null;
  formId?: number | null;
  submissionId?: number | null;
  publicId?: string | null;
  payloadRaw?: string | null;
  payloadBytes?: number | null;
  payloadHash?: string | null;
  replayOf?: number | null;
  replayedBy?: number | null;
}

export interface WebhookEventFilter {
  status?: WebhookEventStatus;
  formId?: number;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
}

export function hashPayload(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * Records one webhook attempt. Never throws: the log must not be able to fail
 * the webhook response (it runs in a finally block on the request path).
 */
export async function recordWebhookEvent(input: WebhookEventInsert): Promise<number | null> {
  try {
    const result = await query<{ id: number }>(
      `
      SET NOCOUNT ON;
      DECLARE @out TABLE (id INT);
      INSERT INTO dbo.webhook_events (
        source, origin, remote_ip, user_agent, auth_result, status, http_status, error_code, error,
        form_id, submission_id, public_id, payload_raw, payload_bytes, payload_hash, replay_of, replayed_by
      )
      OUTPUT INSERTED.id INTO @out (id)
      VALUES (
        @source, @origin, @remoteIp, @userAgent, @authResult, @status, @httpStatus, @errorCode, @error,
        @formId, @submissionId, @publicId, @payloadRaw, @payloadBytes, @payloadHash, @replayOf, @replayedBy
      );
      SELECT id FROM @out;
      `,
      {
        source: input.source ?? "google",
        origin: input.origin ?? "unknown",
        remoteIp: input.remoteIp ?? null,
        userAgent: input.userAgent ?? null,
        authResult: input.authResult,
        status: input.status,
        httpStatus: input.httpStatus,
        errorCode: input.errorCode ?? null,
        error: input.error ?? null,
        formId: input.formId ?? null,
        submissionId: input.submissionId ?? null,
        publicId: input.publicId ?? null,
        payloadRaw: input.payloadRaw ?? null,
        payloadBytes: input.payloadBytes ?? null,
        payloadHash: input.payloadHash ?? null,
        replayOf: input.replayOf ?? null,
        replayedBy: input.replayedBy ?? null
      }
    );
    return result.recordset[0]?.id ?? null;
  } catch (err) {
    logger.error({ err }, "Could not record webhook event");
    return null;
  }
}

export async function listWebhookEvents(
  filter: WebhookEventFilter
): Promise<{ rows: Omit<WebhookEventRow, "payload_raw">[]; total: number }> {
  const where: string[] = [];
  const params: Record<string, string | number | Date> = {};
  if (filter.status) {
    where.push("status = @status");
    params["status"] = filter.status;
  }
  if (filter.formId !== undefined) {
    where.push("form_id = @formId");
    params["formId"] = filter.formId;
  }
  if (filter.from) {
    where.push("received_at >= @from");
    params["from"] = filter.from;
  }
  if (filter.to) {
    where.push("received_at <= @to");
    params["to"] = filter.to;
  }
  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const offset = Math.max(filter.offset ?? 0, 0);

  const rows = await query<Omit<WebhookEventRow, "payload_raw">>(
    `
    SELECT id, source, origin, received_at, remote_ip, user_agent, auth_result, status, http_status,
           error_code, error, form_id, submission_id, public_id, payload_bytes, payload_hash,
           replay_of, replayed_by
    FROM dbo.webhook_events
    ${clause}
    ORDER BY received_at DESC, id DESC
    OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `,
    { ...params, offset, limit }
  );
  const total = await query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.webhook_events ${clause}`,
    params
  );
  return { rows: rows.recordset, total: total.recordset[0]?.n ?? 0 };
}

export async function getWebhookEvent(id: number): Promise<WebhookEventRow | null> {
  const result = await query<WebhookEventRow>(`SELECT * FROM dbo.webhook_events WHERE id = @id`, { id });
  return result.recordset[0] ?? null;
}

export async function hasSuccessfulReplay(id: number): Promise<boolean> {
  const result = await query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.webhook_events WHERE replay_of = @id AND status = 'succeeded'`,
    { id }
  );
  return (result.recordset[0]?.n ?? 0) > 0;
}
