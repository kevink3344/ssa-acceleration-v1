import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import type { WebhookEventOrigin } from "../db/webhook-events.js";
import { createSubmission } from "../services/intake.js";
import { answersToInput, webhookPayloadSchema } from "../services/submission-schemas.js";

/**
 * Classifies where a live webhook attempt came from. Both a Google Form
 * submission (through the Apps Script) and a direct API call hit the same
 * endpoint, so the distinction is inferred from what the caller sends:
 * the Apps Script identifies itself in the User-Agent and includes Google's
 * per-question item_id on each answer. A hand-built payload (curl, Postman,
 * the Apps Script's testWebhook()) has neither.
 */
export function classifyWebhookOrigin(userAgent: string | null, body: unknown): WebhookEventOrigin {
  if (userAgent && /google-apps-script/i.test(userAgent)) return "form";
  const answers =
    body && typeof body === "object" && Array.isArray((body as { answers?: unknown }).answers)
      ? ((body as { answers?: unknown[] }).answers ?? [])
      : [];
  const hasItemId = answers.some(
    (a) => a && typeof a === "object" && typeof (a as { item_id?: unknown }).item_id === "string" && (a as { item_id: string }).item_id.trim() !== ""
  );
  return hasItemId ? "form" : "api";
}

export interface IntakeOutcome {
  status: "succeeded" | "failed";
  httpStatus: number;
  errorCode: string | null;
  error?: string;
  body: unknown;
  formId: number | null;
  submissionId?: number;
  publicId?: string;
}

interface FormRow {
  id: number;
  form_key: string;
  school_year: string;
  status: string;
}

/**
 * The Google Forms webhook checks, moved out of the route so the live handler
 * and the replay handler run exactly the same logic. Returns the outcome; the
 * caller records it in dbo.webhook_events and sends `body` with `httpStatus`.
 */
export async function handleGoogleWebhookPayload(
  body: unknown,
  meta: { ip?: string | null; actorLabel?: string; origin?: string | null } = {}
): Promise<IntakeOutcome> {
  const parsed = webhookPayloadSchema.safeParse(body);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) details[issue.path.join(".") || "(root)"] ??= issue.message;
    return {
      status: "failed",
      httpStatus: 422,
      errorCode: "validation_failed",
      error: "The payload did not match the expected shape.",
      body: { error: { code: "VALIDATION_FAILED", message: "The payload did not match the expected shape.", details } },
      formId: null
    };
  }

  const form = (
    await query<FormRow>(`SELECT id, form_key, school_year, status FROM dbo.forms WHERE form_key = @key`, {
      key: parsed.data.form_key
    })
  ).recordset[0];
  if (!form) {
    const message = `No form is registered with key "${parsed.data.form_key}".`;
    return {
      status: "failed",
      httpStatus: 404,
      errorCode: "form_not_found",
      error: message,
      body: { error: { code: "FORM_NOT_FOUND", message } },
      formId: null
    };
  }
  if (form.status !== "published") {
    const message = "This form is not accepting submissions.";
    return {
      status: "failed",
      httpStatus: 409,
      errorCode: "form_not_published",
      error: message,
      body: { error: { code: "FORM_UNPUBLISHED", message } },
      formId: form.id
    };
  }

  const input = answersToInput(parsed.data);
  const missing: string[] = [];
  for (const [key, label] of [
    ["email", "email"],
    ["parentName", "parent_name"],
    ["schoolName", "school_name"],
    ["calendarType", "calendar_type"],
    ["studentFirstName", "student_first_name"],
    ["studentLastName", "student_last_name"],
    ["studentId", "student_id"],
    ["requestArea", "request_area"]
  ] as const) {
    if (!input[key]) missing.push(label);
  }
  if (missing.length > 0) {
    return {
      status: "failed",
      httpStatus: 422,
      errorCode: "missing_fields",
      error: "Required answers are missing.",
      body: {
        error: {
          code: "MISSING_FIELDS",
          message: "Required answers are missing.",
          details: { missing: missing.join(", ") }
        }
      },
      formId: form.id
    };
  }

  try {
    const result = await createSubmission(
      {
        email: input.email!,
        parentName: input.parentName!,
        schoolName: input.schoolName!,
        calendarType: input.calendarType!,
        schoolLevel: input.schoolLevel ?? null,
        studentFirstName: input.studentFirstName!,
        studentLastName: input.studentLastName!,
        studentId: input.studentId!,
        studentGradeLevel: input.studentGradeLevel ?? null,
        homeroomTeacher: input.homeroomTeacher ?? null,
        requestArea: input.requestArea!
      },
      {
        source: "google_form",
        formId: form.id,
        formKey: form.form_key,
        origin: meta.origin ?? null
      }
    );

    await audit(
      {
        actorUserId: null,
        actorLabel: meta.actorLabel ?? `webhook:${form.form_key}`,
        action: "submission.received",
        entityType: "submission",
        entityId: result.id,
        after: {
          publicId: result.publicId,
          schoolId: result.schoolId,
          schoolMatch: result.schoolMatchMethod,
          duplicate: result.isDuplicate,
          windowStatus: result.windowStatus,
          unmapped: input.unmapped
        },
        ip: meta.ip ?? null
      },
      (err) => logger.error({ err }, "Audit write failed for webhook submission")
    );

    return {
      status: "succeeded",
      httpStatus: 201,
      errorCode: null,
      body: {
        public_id: result.publicId,
        id: result.id,
        school_matched: result.schoolId !== null,
        school_match_method: result.schoolMatchMethod,
        duplicate: result.isDuplicate,
        window_status: result.windowStatus,
        message: "Submission received."
      },
      formId: form.id,
      submissionId: result.id,
      publicId: result.publicId
    };
  } catch (err) {
    logger.error({ err }, "Webhook submission failed");
    return {
      status: "failed",
      httpStatus: 500,
      errorCode: "internal_error",
      error: err instanceof Error ? err.message : String(err),
      body: { error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
      formId: form.id
    };
  }
}
