import { Router } from "express";
import { audit } from "../auth/audit.js";
import { secretsMatch } from "../auth/crypto.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { createSubmission } from "../services/intake.js";
import { answersToInput, webhookPayloadSchema } from "../services/submission-schemas.js";

export const webhookRouter: Router = Router();

interface FormRow {
  id: number;
  form_key: string;
  school_year: string;
  status: string;
}

/**
 * PUBLIC: POST /api/webhook/google
 *
 * Guarded by the X-Webhook-Secret header (constant-time compare, fails closed
 * when the secret is unset). Accepts the flat field names the Apps Script
 * sends. The submission is always stored; school matching, duplicates, and the
 * window check are recorded on the row rather than rejecting the request.
 */
webhookRouter.post("/google", async (req, res, next) => {
  try {
    if (!secretsMatch(env.GOOGLE_FORMS_WEBHOOK_SECRET, req.header("x-webhook-secret"))) {
      throw new HttpError(401, "INVALID_SECRET", "Invalid or missing webhook secret.");
    }

    const parsed = webhookPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      const details: Record<string, string> = {};
      for (const issue of parsed.error.issues) details[issue.path.join(".") || "(root)"] ??= issue.message;
      throw new HttpError(422, "VALIDATION_FAILED", "The payload did not match the expected shape.", details);
    }

    const form = (
      await query<FormRow>(`SELECT id, form_key, school_year, status FROM dbo.forms WHERE form_key = @key`, {
        key: parsed.data.form_key
      })
    ).recordset[0];
    if (!form) {
      throw new HttpError(404, "FORM_NOT_FOUND", `No form is registered with key "${parsed.data.form_key}".`);
    }
    if (form.status !== "published") {
      throw new HttpError(409, "FORM_UNPUBLISHED", "This form is not accepting submissions.");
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
      throw new HttpError(422, "MISSING_FIELDS", "Required answers are missing.", {
        missing: missing.join(", ")
      });
    }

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
        formKey: form.form_key
      }
    );

    await audit(
      {
        actorUserId: null,
        actorLabel: `webhook:${form.form_key}`,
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
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for webhook submission")
    );

    res.status(201).json({
      public_id: result.publicId,
      id: result.id,
      school_matched: result.schoolId !== null,
      school_match_method: result.schoolMatchMethod,
      duplicate: result.isDuplicate,
      window_status: result.windowStatus,
      message: "Submission received."
    });
  } catch (err) {
    next(err);
  }
});
