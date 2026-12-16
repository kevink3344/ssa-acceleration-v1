import { Router } from "express";
import { audit } from "../auth/audit.js";
import { clientIp, normalizeIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam } from "../middleware/validate.js";
import {
  getWebhookEvent,
  hasSuccessfulReplay,
  hashPayload,
  listWebhookEvents,
  recordWebhookEvent,
  type WebhookEventRow
} from "../db/webhook-events.js";
import { handleGoogleWebhookPayload } from "../webhook/intake.js";

export const webhookEventsRouter: Router = Router();

webhookEventsRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

function toApi(row: Omit<WebhookEventRow, "payload_raw"> & { payload_raw?: string | null }, includePayload = false) {
  return {
    id: row.id,
    source: row.source,
    origin: row.origin,
    receivedAt: row.received_at.toISOString(),
    remoteIp: normalizeIp(row.remote_ip),
    userAgent: row.user_agent,
    authResult: row.auth_result,
    status: row.status,
    httpStatus: row.http_status,
    errorCode: row.error_code,
    error: row.error,
    formId: row.form_id,
    submissionId: row.submission_id,
    publicId: row.public_id,
    payloadBytes: row.payload_bytes,
    payloadHash: row.payload_hash,
    replayOf: row.replay_of,
    replayedBy: row.replayed_by,
    ...(includePayload ? { payloadRaw: row.payload_raw ?? null } : {})
  };
}

webhookEventsRouter.get("/", async (req, res, next) => {
  try {
    const status = req.query["status"] === "failed" || req.query["status"] === "succeeded" ? req.query["status"] : undefined;
    const formId = req.query["form_id"] !== undefined ? Number(req.query["form_id"]) : undefined;
    const from = typeof req.query["from"] === "string" ? new Date(req.query["from"]) : undefined;
    const to = typeof req.query["to"] === "string" ? new Date(req.query["to"]) : undefined;
    const limit = req.query["limit"] !== undefined ? Number(req.query["limit"]) : undefined;
    const offset = req.query["offset"] !== undefined ? Number(req.query["offset"]) : undefined;

    const { rows, total } = await listWebhookEvents({
      status,
      formId: Number.isInteger(formId) ? formId : undefined,
      from: from && !Number.isNaN(from.getTime()) ? from : undefined,
      to: to && !Number.isNaN(to.getTime()) ? to : undefined,
      limit: Number.isInteger(limit) ? limit : undefined,
      offset: Number.isInteger(offset) ? offset : undefined
    });
    res.json({ events: rows.map((r) => toApi(r)), total });
  } catch (err) {
    next(err);
  }
});

webhookEventsRouter.post("/replay", async (req, res, next) => {
  try {
    const body = req.body as { event_ids?: unknown; form_id?: unknown } | undefined;
    const ids = Array.isArray(body?.event_ids)
      ? body.event_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    if (ids.length === 0) {
      throw new HttpError(422, "VALIDATION_FAILED", "Provide event_ids to replay.");
    }
    if (ids.length > 200) {
      throw new HttpError(422, "VALIDATION_FAILED", "At most 200 events can be replayed at once.");
    }

    const results: Array<{ id: number; status: string; public_id: string | null; error_code: string | null }> = [];
    for (const id of ids) {
      try {
        const result = await replayOne(id, req.auth!.userId, clientIp(req));
        results.push({ id, status: result.status, public_id: result.public_id, error_code: result.error_code });
      } catch (err) {
        results.push({
          id,
          status: "failed",
          public_id: null,
          error_code: err instanceof HttpError ? err.code : "internal_error"
        });
      }
    }
    res.json({
      attempted: ids.length,
      succeeded: results.filter((r) => r.status === "succeeded").length,
      failed: results.filter((r) => r.status !== "succeeded").length,
      results
    });
  } catch (err) {
    next(err);
  }
});

webhookEventsRouter.get("/:id", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const row = await getWebhookEvent(id);
    if (!row) throw new HttpError(404, "NOT_FOUND", "Webhook event not found.");
    res.json({ event: toApi(row, true) });
  } catch (err) {
    next(err);
  }
});

webhookEventsRouter.post("/:id/replay", async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const result = await replayOne(id, req.auth!.userId, clientIp(req));
    res.json({ event: result });
  } catch (err) {
    next(err);
  }
});

interface ReplayResult {
  id: number;
  status: string;
  public_id: string | null;
  error_code: string | null;
}

/**
 * Replays one failed event through the same intake logic the live handler
 * uses. Guards: not found (404), nothing to replay (409), already succeeded
 * (409), already replayed successfully (409). The original row is untouched;
 * the replay is recorded as a new row with replay_of = id.
 */
async function replayOne(id: number, userId: number, ip: string | null) {
  const row = await getWebhookEvent(id);
  if (!row) throw new HttpError(404, "NOT_FOUND", "Webhook event not found.");
  if (!row.payload_raw) {
    throw new HttpError(409, "NOT_REPLAYABLE", "This event has no stored payload to replay.");
  }
  if (row.status === "succeeded") {
    throw new HttpError(409, "ALREADY_SUCCEEDED", "This event already succeeded; nothing to replay.");
  }
  if (await hasSuccessfulReplay(id)) {
    throw new HttpError(409, "ALREADY_REPLAYED", "This event has already been replayed successfully.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payload_raw);
  } catch {
    throw new HttpError(409, "NOT_REPLAYABLE", "The stored payload is not valid JSON.");
  }

  const outcome = await handleGoogleWebhookPayload(parsed, {
    ip,
    actorLabel: `replay:${id}`,
    origin: "replay"
  });

  const newId = await recordWebhookEvent({
    source: "google",
    origin: "replay",
    remoteIp: ip,
    userAgent: row.user_agent,
    authResult: "ok",
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    errorCode: outcome.errorCode,
    error: outcome.error ?? null,
    formId: outcome.formId,
    submissionId: outcome.submissionId ?? null,
    publicId: outcome.publicId ?? null,
    payloadRaw: row.payload_raw,
    payloadBytes: row.payload_bytes,
    payloadHash: row.payload_hash ?? hashPayload(row.payload_raw),
    replayOf: id,
    replayedBy: userId
  });

  await audit(
    {
      actorUserId: userId,
      actorLabel: `user:${userId}`,
      action: "webhook.replayed",
      entityType: "webhook_event",
      entityId: newId ?? id,
      before: { eventId: id, status: row.status, errorCode: row.error_code },
      after: { eventId: newId, status: outcome.status, errorCode: outcome.errorCode, publicId: outcome.publicId }
    },
    () => undefined
  );

  const created = newId ? await getWebhookEvent(newId) : null;
  const result: ReplayResult = {
    id: newId ?? id,
    status: outcome.status,
    public_id: outcome.publicId ?? null,
    error_code: outcome.errorCode
  };
  return created ? { ...toApi(created, true), ...result } : result;
}
