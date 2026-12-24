import { getPool, query } from "../db/pool.js";
import { logger } from "../config/logger.js";
import { calendarGroup, evaluateWindowWithExceptions, resolveSchoolYear, windowRangesForYear } from "./windows.js";
import { matchSchool, queueMatchReview } from "./school-match.js";
import { validateInBackground } from "./student-id.js";
import { recordActivityEvent, recordAddedLabel } from "./activity.js";
import { findDuplicate } from "./duplicates.js";
import { notifySchoolStaff, notifySsStaff } from "./notifications.js";
import { isMissingColumnError } from "./submission-review.js";
import type { SubmissionInput } from "./submission-schemas.js";

export interface IntakeResult {
  id: number;
  publicId: string;
  schoolId: number | null;
  schoolMatchMethod: string;
  schoolMatchConfidence: number | null;
  isDuplicate: boolean;
  duplicateOfId: number | null;
  windowStatus: "within" | "outside";
  schoolYear: string;
  studentIdVerified: string;
}

interface FormRow {
  id: number;
  form_key: string;
  school_year: string;
  calendar_scope: string;
  status: string;
}

/** Allocates the next public id for a form, e.g. SSA-2027-001842. */
async function nextPublicId(formId: number | null, schoolYear: string): Promise<string> {
  const endYear = schoolYear.split("-")[1] ?? String(new Date().getFullYear());
  let seq: number;
  if (formId) {
    const result = await query<{ submission_seq: number }>(
      `UPDATE dbo.forms SET submission_seq = submission_seq + 1, updated_at = SYSUTCDATETIME()
       OUTPUT INSERTED.submission_seq WHERE id = @id`,
      { id: formId }
    );
    seq = result.recordset[0]?.submission_seq ?? 1;
  } else {
    const result = await query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM dbo.submissions WHERE school_year = @year`,
      { year: schoolYear }
    );
    seq = (result.recordset[0]?.n ?? 0) + 1;
  }

  // A form's sequence can lag behind rows created manually or seeded for the
  // same year, so skip any id that is already taken.
  const prefix = `SSA-${endYear}-`;
  const taken = await query<{ public_id: string }>(
    `SELECT public_id FROM dbo.submissions WHERE public_id LIKE @prefix`,
    { prefix: `${prefix}%` }
  );
  const used = new Set(taken.recordset.map((r) => r.public_id));
  let candidate = `${prefix}${String(seq).padStart(6, "0")}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(6, "0")}`;
  }
  return candidate;
}

/**
 * Stores a submission from the webhook or a manual entry.
 *
 * Always accepts, then flags: school matching, duplicate detection, and the
 * window check all run here and are recorded on the row. Student ID validation
 * runs in the background so a slow SIS never delays the caller.
 */
export async function createSubmission(
  input: SubmissionInput,
  options: {
    source: "google_form" | "manual";
    formId?: number | null;
    formKey?: string | null;
    createdByUserId?: number | null;
    schoolId?: number | null;
    schoolMatchMethod?: string;
    schoolNameRaw?: string;
    receivedAt?: Date;
    /** Where a webhook submission came from (form / api / test / replay). */
    origin?: string | null;
    /** Test records are hidden from staff; production is the default. */
    recordMode?: "production" | "test";
  }
): Promise<IntakeResult> {
  const receivedAt = options.receivedAt ?? new Date();

  const form = options.formId
    ? (
        await query<FormRow>(
          `SELECT id, form_key, school_year, calendar_scope, status FROM dbo.forms WHERE id = @id`,
          { id: options.formId }
        )
      ).recordset[0] ?? null
    : null;

  // The forms are reused every year, so the year comes from the active
  // submission window (or the date), never from the form row.
  const { year, window } = await resolveSchoolYear();

  // School: an explicit school id (manual entry) wins; otherwise match the name.
  let schoolId: number | null = options.schoolId ?? null;
  let matchMethod: string = options.schoolMatchMethod ?? (schoolId ? "manual" : "unresolved");
  let matchConfidence: number | null = schoolId ? 1 : null;
  if (!schoolId) {
    const match = await matchSchool(input.schoolName);
    schoolId = match.schoolId;
    matchMethod = match.method;
    matchConfidence = match.confidence;
  }

  const group = calendarGroup(input.calendarType);
  const ranges = await windowRangesForYear(year);
  const { status: windowStatus, range, exception } = await evaluateWindowWithExceptions(
    ranges,
    year,
    input.calendarType,
    receivedAt
  );
  const duplicateOf = await findDuplicate(year, input.studentId, input.requestArea);
  const publicId = await nextPublicId(form?.id ?? null, year);

  const pool = await getPool();
  const tx = pool.transaction();
  await tx.begin();
  let inserted: { id: number } | undefined;
  try {
    const recordMode = options.recordMode ?? "production";
    const insertColumns = `
        SET NOCOUNT ON;
        DECLARE @out TABLE (id INT);
        INSERT INTO dbo.submissions (
          public_id, form_id, form_key, school_id, school_name_raw, school_match_method, school_match_confidence,
          school_year, calendar_type, calendar_group, school_level,
          student_first_name, student_last_name, student_grade_level, student_id,
          parent_name, email, request_area, homeroom_teacher,
          is_duplicate, duplicate_of_id, window_status, window_id, window_range_id, exception_window_id, received_at, source, created_by_user_id,
          record_mode
        )
        OUTPUT INSERTED.id INTO @out (id)
        VALUES (
          @publicId, @formId, @formKey, @schoolId, @schoolNameRaw, @matchMethod, @matchConfidence,
          @schoolYear, @calendarType, @calendarGroup, @schoolLevel,
          @firstName, @lastName, @gradeLevel, @studentId,
          @parentName, @email, @requestArea, @homeroom,
          @isDuplicate, @duplicateOfId, @windowStatus, @windowId, @windowRangeId, @exceptionWindowId, @receivedAt, @source, @createdBy,
          @recordMode
        );
        SELECT id FROM @out;
    `;
    const insertWithoutMode = insertColumns
      .replace(", source, created_by_user_id,\n          record_mode", ", source, created_by_user_id")
      .replace(", @source, @createdBy,\n          @recordMode", ", @source, @createdBy");
    const insert = async (sql: string, withMode: boolean) => {
      const request = tx
        .request()
        .input("publicId", publicId)
        .input("formId", form?.id ?? null)
        .input("formKey", options.formKey ?? form?.form_key ?? null)
        .input("schoolId", schoolId)
        .input("schoolNameRaw", (options.schoolNameRaw ?? input.schoolName).trim())
        .input("matchMethod", matchMethod)
        .input("matchConfidence", matchConfidence)
        .input("schoolYear", year)
        .input("calendarType", input.calendarType)
        .input("calendarGroup", group)
        .input("schoolLevel", input.schoolLevel)
        .input("firstName", input.studentFirstName)
        .input("lastName", input.studentLastName)
        .input("gradeLevel", input.studentGradeLevel)
        .input("studentId", input.studentId)
        .input("parentName", input.parentName)
        .input("email", input.email)
        .input("requestArea", input.requestArea)
        .input("homeroom", input.homeroomTeacher)
        .input("isDuplicate", duplicateOf !== null)
        .input("duplicateOfId", duplicateOf)
        .input("windowStatus", windowStatus)
        .input("windowId", window?.id ?? null)
        .input("windowRangeId", range?.id ?? null)
        .input("exceptionWindowId", exception?.id ?? null)
        .input("receivedAt", receivedAt)
        .input("source", options.source)
        .input("createdBy", options.createdByUserId ?? null);
      if (withMode) request.input("recordMode", recordMode);
      return request.query<{ id: number }>(sql);
    };
    try {
      inserted = (await insert(insertColumns, true)).recordset[0];
    } catch (err) {
      // record_mode (026) may not exist yet: insert without it so intake still works.
      if (!isMissingColumnError(err)) throw err;
      inserted = (await insert(insertWithoutMode, false)).recordset[0];
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  }

  const id = inserted?.id;
  if (!id) throw new Error("Submission insert returned no id");

  if (matchMethod === "fuzzy" || matchMethod === "unresolved") {
    const match = await matchSchool(input.schoolName);
    if (match.needsReview) {
      await queueMatchReview(input.schoolName, match, id).catch((err) =>
        logger.error({ err }, "Could not queue school match review")
      );
    }
  }

  await recordActivityEvent({
    submissionId: id,
    eventType: "record_added",
    body: `Record added via ${recordAddedLabel(options.source, options.origin)}`
  });

  validateInBackground(id, input.studentId);

  const linkPath = `/submissions?submissionId=${id}`;
  const studentLabel = `${input.studentFirstName} ${input.studentLastName}`;
  if (windowStatus === "outside") {
    await notifySchoolStaff(schoolId, {
      type: "submission_flagged",
      title: "Submission received outside the window",
      body: `${studentLabel} (${publicId}) was received outside the testing window.`,
      linkPath,
      submissionId: id
    });
  }
  if (duplicateOf !== null) {
    await notifySchoolStaff(schoolId, {
      type: "submission_flagged",
      title: "Duplicate submission received",
      body: `${studentLabel} (${publicId}) matches an existing ${input.requestArea} request.`,
      linkPath,
      submissionId: id
    });
  }
  if (matchMethod === "fuzzy" || matchMethod === "unresolved") {
    await notifySsStaff({
      type: "school_match_review",
      title: "School match needs review",
      body: `"${input.schoolName}" could not be matched confidently for ${publicId}.`,
      linkPath: "/school-matching",
      submissionId: id
    });
  }

  return {
    id,
    publicId,
    schoolId,
    schoolMatchMethod: matchMethod,
    schoolMatchConfidence: matchConfidence,
    isDuplicate: duplicateOf !== null,
    duplicateOfId: duplicateOf,
    windowStatus,
    schoolYear: year,
    studentIdVerified: "unverified"
  };
}
