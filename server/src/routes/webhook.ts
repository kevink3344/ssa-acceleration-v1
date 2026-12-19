import { Router, type Request } from "express";
import { z } from "zod";
import { secretsMatch } from "../auth/crypto.js";
import { env } from "../config/env.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { validateBody } from "../middleware/validate.js";
import { query } from "../db/pool.js";
import { hashPayload, recordWebhookEvent } from "../db/webhook-events.js";
import { classifyWebhookOrigin, handleGoogleWebhookPayload, type IntakeOutcome } from "../webhook/intake.js";
import { findWindowRange, resolveSchoolYear, windowRangesForYear } from "../services/windows.js";

export const webhookRouter: Router = Router();

interface RawBodyRequest extends Request {
  rawBody?: string;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function bodyFormId(body: unknown): number | null {
  if (body && typeof body === "object" && "form_id" in body) {
    const id = Number((body as { form_id?: unknown }).form_id);
    return Number.isInteger(id) ? id : null;
  }
  return null;
}

/**
 * PUBLIC: POST /api/webhook/google
 *
 * Guarded by the X-Webhook-Secret header (constant-time compare, fails closed
 * when the secret is unset). The attempt is recorded in dbo.webhook_events
 * BEFORE the checks run, so rejected attempts (bad secret, malformed body,
 * unknown or unpublished form) are visible in Admin -> Webhook Log. The
 * submission itself is always stored; school matching, duplicates, and the
 * window check are recorded on the row rather than rejecting the request.
 */
webhookRouter.post("/google", async (req, res) => {
  const rawReq = req as RawBodyRequest;
  const rawBody = rawReq.rawBody ?? safeStringify(req.body);
  const payloadBytes = Buffer.byteLength(rawBody, "utf8");
  const payloadStored = payloadBytes <= 64 * 1024 ? rawBody : rawBody.slice(0, 64 * 1024);
  const payloadHash = hashPayload(rawBody);
  const ip = clientIp(req);
  const userAgent = req.header("user-agent") ?? null;

  const secretHeader = req.header("x-webhook-secret");
  const secretOk = secretsMatch(env.GOOGLE_FORMS_WEBHOOK_SECRET, secretHeader);

  let outcome: IntakeOutcome;
  if (!secretOk) {
    outcome = {
      status: "failed",
      httpStatus: 401,
      errorCode: "unauthorized",
      error: "Invalid or missing webhook secret.",
      body: { error: { code: "INVALID_SECRET", message: "Invalid or missing webhook secret." } },
      formId: bodyFormId(req.body)
    };
  } else {
    try {
      outcome = await handleGoogleWebhookPayload(req.body, {
        ip,
        origin: classifyWebhookOrigin(userAgent, req.body)
      });
    } catch (err) {
      outcome = {
        status: "failed",
        httpStatus: 500,
        errorCode: "internal_error",
        error: err instanceof Error ? err.message : String(err),
        body: { error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
        formId: bodyFormId(req.body)
      };
    }
  }

  // Log first, decide second: the attempt is recorded even when it fails.
  // Never store the payload for a failed secret check (attacker-supplied).
  await recordWebhookEvent({
    source: "google",
    origin: classifyWebhookOrigin(userAgent, req.body),
    remoteIp: ip,
    userAgent,
    authResult: secretOk ? "ok" : secretHeader ? "invalid" : "missing",
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    errorCode: outcome.errorCode,
    error: outcome.error ?? null,
    formId: outcome.formId,
    submissionId: outcome.submissionId ?? null,
    publicId: outcome.publicId ?? null,
    payloadRaw: secretOk ? payloadStored : null,
    payloadBytes,
    payloadHash
  });

  res.status(outcome.httpStatus).json(outcome.body);
});

const testWebhookSchema = z.object({
  name: z.string().trim().min(1, "Provide a name for this test").max(120),
  form_key: z.string().trim().min(1).max(60).optional(),
  student_id: z.string().trim().min(1).max(20).optional(),
  school_id: z.coerce.number().int().positive().optional()
});

/**
 * ADMIN/STAFF: POST /api/webhook/google/test
 *
 * Sends a sample Google Forms payload through the same intake path as the live
 * webhook so staff can verify the pipeline without submitting the real form.
 * The caller supplies a `name` (recorded on the event and used in the sample
 * parent name), optionally a `form_key` (defaults to the first registered
 * form), a `student_id`, and a `school_id` (chosen from the school list).
 * The attempt is recorded in dbo.webhook_events like any other, and the
 * resulting submission is a normal row (flagged as a test in the audit trail).
 */
webhookRouter.post(
  "/google/test",
  requireAuth,
  requireRole("ssa_admin", "ssa_staff"),
  validateBody(testWebhookSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof testWebhookSchema>;
      const formKey = body.form_key ?? "ssa-standard";

      let schoolName = "Apex Elementary";
      if (body.school_id !== undefined) {
        const school = (
          await query<{ name: string }>(`SELECT name FROM dbo.schools WHERE id = @id`, { id: body.school_id })
        ).recordset[0];
        if (!school) throw new HttpError(422, "INVALID_SCHOOL", "Choose a school from the list.");
        schoolName = school.name;
      }

      const payload = {
        form_key: formKey,
        answers: [
          { label: "email", value: "test.parent@example.com" },
          { label: "parent_name", value: `Test Parent (${body.name})` },
          { label: "school_name", value: schoolName },
          { label: "calendar_type", value: formKey.includes("track4") ? "Track 4" : "Traditional" },
          { label: "student_first_name", value: "Test" },
          { label: "student_last_name", value: body.name },
          { label: "student_id", value: body.student_id ?? `TEST-${Date.now().toString().slice(-8)}` },
          { label: "student_grade_level", value: "4th" },
          { label: "homeroom_teacher", value: "Ms. Test" },
          { label: "request_area", value: "Math" }
        ]
      };

      const outcome = await handleGoogleWebhookPayload(payload, {
        ip: clientIp(req),
        actorLabel: `webhook-test:${body.name}`,
        origin: "test"
      });

      const raw = JSON.stringify(payload);
      const eventId = await recordWebhookEvent({
        source: "google",
        origin: "test",
        remoteIp: clientIp(req),
        userAgent: req.header("user-agent") ?? null,
        authResult: "ok",
        status: outcome.status,
        httpStatus: outcome.httpStatus,
        errorCode: outcome.errorCode,
        error: outcome.error ?? null,
        formId: outcome.formId,
        submissionId: outcome.submissionId ?? null,
        publicId: outcome.publicId ?? null,
        payloadRaw: raw,
        payloadBytes: Buffer.byteLength(raw, "utf8"),
        payloadHash: hashPayload(raw)
      });

      if (outcome.status !== "succeeded") {
        throw new HttpError(outcome.httpStatus, outcome.errorCode ?? "TEST_FAILED", outcome.error ?? "Test webhook failed.");
      }

      res.status(201).json({
        event_id: eventId,
        name: body.name,
        form_key: formKey,
        public_id: outcome.publicId ?? null,
        submission_id: outcome.submissionId ?? null,
        message: "Test webhook accepted."
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUBLIC (secret-guarded): GET /api/webhook/google/status?form_key=ssa-standard
 *
 * Tells the Apps Script whether the form should be accepting responses right
 * now, based on the active submission window and the form's calendar scope
 * (standard vs Track 4). The script calls this on a time-driven trigger and
 * toggles the form's "accepting responses" setting accordingly.
 *
 * Returns: { form_key, school_year, open, window_opens, window_closes, reason }
 */
webhookRouter.get("/google/status", async (req, res, next) => {
  try {
    if (!secretsMatch(env.GOOGLE_FORMS_WEBHOOK_SECRET, req.header("x-webhook-secret"))) {
      throw new HttpError(401, "INVALID_SECRET", "Invalid or missing webhook secret.");
    }
    const formKey = typeof req.query["form_key"] === "string" ? req.query["form_key"].trim() : "";
    if (!formKey) {
      throw new HttpError(422, "VALIDATION_FAILED", "Provide a form_key query parameter.");
    }

    const form = (
      await query<{ id: number; form_key: string; school_year: string; calendar_scope: string; status: string }>(
        `SELECT id, form_key, school_year, calendar_scope, status FROM dbo.forms WHERE form_key = @key`,
        { key: formKey }
      )
    ).recordset[0];
    if (!form) {
      throw new HttpError(404, "FORM_NOT_FOUND", `No form is registered with key "${formKey}".`);
    }

    const { year, window } = await resolveSchoolYear();
    if (!window) {
      res.json({
        form_key: form.form_key,
        school_year: year,
        open: false,
        window_opens: null,
        window_closes: null,
        reason: "No submission window is configured."
      });
      return;
    }

    // The form's calendar scope maps to the year's matching window range
    // (standard → the Standard range, track4 → the Track 4 range).
    const ranges = await windowRangesForYear(year);
    const calendarType = form.calendar_scope === "track4" ? "Track 4" : "Traditional";
    const range = findWindowRange(ranges, calendarType);
    if (!range) {
      res.json({
        form_key: form.form_key,
        school_year: year,
        open: false,
        window_opens: null,
        window_closes: null,
        reason: "No submission window is configured for this calendar."
      });
      return;
    }
    const opens = range.opens_at;
    const closes = range.closes_at;
    const now = Date.now();
    const open = now >= opens.getTime() && now <= closes.getTime();
    const reason = open
      ? "Within the submission window."
      : now < opens.getTime()
        ? "The submission window has not opened yet."
        : "The submission window has closed.";

    res.json({
      form_key: form.form_key,
      school_year: year,
      open,
      window_opens: opens.toISOString(),
      window_closes: closes.toISOString(),
      reason
    });
  } catch (err) {
    next(err);
  }
});