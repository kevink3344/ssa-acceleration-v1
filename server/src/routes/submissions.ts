import { Router, raw } from "express";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import { query } from "../db/pool.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import type { Request } from "express";
import { HttpError } from "../middleware/errors.js";
import { pagination, parseIdParam, validateBody } from "../middleware/validate.js";
import { createSubmission } from "../services/intake.js";
import { notifyStudentIdResult, recordChecks, validateInBackground, validateStudentId } from "../services/student-id.js";
import { insertForUsers, notifySchoolStaff } from "../services/notifications.js";
import {
  attachmentAddedLabel,
  attachmentDeletedLabel,
  recordActivityEvent,
  recordDeletedLabel,
  recordEditedLabel,
  recordRestoredLabel,
  recordReviewedLabel,
  recordUnreviewedLabel,
  studentIdCheckLabel
} from "../services/activity.js";
import {
  deletedAttachmentIdsForTestRecords,
  findAttachment,
  findAttachmentWithContent,
  insertAttachment,
  listAttachments,
  listDeletedAttachments,
  purgeAttachment,
  restoreAttachment,
  softDeleteAttachment,
  toAttachmentMeta
} from "../db/attachments.js";
import {
  commentSchema,
  deleteSubmissionSchema,
  manualSubmissionSchema,
  schoolStaffUpdateSchema,
  shareSubmissionSchema,
  ssaStaffUpdateSchema,
  type ManualSubmission
} from "../services/submission-schemas.js";
import { activeExceptionWindows, calendarGroup, windowForYear, windowRangesForYear } from "../services/windows.js";
import { findDuplicate } from "../services/duplicates.js";
import { deriveEditEffects } from "../services/submission-edit.js";
import { canAccessSchool } from "../services/submission-scope.js";
import { flagReasonChanged, isMissingColumnError } from "../services/submission-review.js";
import { canSeeTestRecords, isTestRecord, recordModeFilter } from "../services/record-mode.js";
import { isTestModeEnabled } from "./settings.js";
import { canShareWith, shareNotificationBody, submissionLinkPath } from "../services/submission-share.js";
import { PdfBuilder, truncate } from "../services/pdf.js";

export const submissionsRouter: Router = Router();

submissionsRouter.use(requireAuth);

interface SubmissionRow {
  id: number;
  public_id: string;
  school_id: number | null;
  school_name: string | null;
  school_name_raw: string;
  school_match_method: string;
  school_match_confidence: number | null;
  school_year: string;
  calendar_type: string;
  calendar_group: string;
  school_level: string | null;
  student_first_name: string;
  student_last_name: string;
  student_grade_level: string | null;
  student_id: string;
  student_canvas_id: string | null;
  student_id_verified: string;
  student_id_checked_at: Date | null;
  student_id_check_error: string | null;
  parent_name: string;
  email: string;
  request_area: string;
  homeroom_teacher: string | null;
  is_duplicate: boolean;
  duplicate_of_id: number | null;
  window_status: string;
  exception_window_id: number | null;
  exception_window_name: string | null;
  window_range_id: number | null;
  window_range_name: string | null;
  received_at: Date;
  source: string;
  score: number | null;
  score_note: string | null;
  qualified: string | null;
  qualified_at: Date | null;
  parent_permission: string | null;
  ssa_folder: string | null;
  current_placement: string | null;
  additional_information: string | null;
  reviewed_at: Date | null;
  reviewed_by_user_id: number | null;
  reviewed_by_name: string | null;
  record_mode: string | null;
  deleted_at: Date | null;
  deleted_by_user_id: number | null;
  deleted_by_name: string | null;
  delete_reason: string | null;
  row_version: Buffer;
  created_at: Date;
  updated_at: Date;
}

const SELECT_SUBMISSION = `
  SELECT s.*, sc.name AS school_name,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS reviewed_by_name,
         CASE WHEN du.id IS NULL THEN NULL ELSE du.first_name + ' ' + du.last_name END AS deleted_by_name,
         ew.name AS exception_window_name,
         wr.name AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.users u ON u.id = s.reviewed_by_user_id
  LEFT JOIN dbo.users du ON du.id = s.deleted_by_user_id
  LEFT JOIN dbo.exception_windows ew ON ew.id = s.exception_window_id
  LEFT JOIN dbo.submission_window_ranges wr ON wr.id = s.window_range_id
`;

/** Column list used when the window_ranges migration (024) has not run yet. */
const SELECT_SUBMISSION_WITHOUT_RANGE = `
  SELECT s.*, sc.name AS school_name,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS reviewed_by_name,
         CASE WHEN du.id IS NULL THEN NULL ELSE du.first_name + ' ' + du.last_name END AS deleted_by_name,
         ew.name AS exception_window_name,
         CAST(NULL AS INT) AS window_range_id,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.users u ON u.id = s.reviewed_by_user_id
  LEFT JOIN dbo.users du ON du.id = s.deleted_by_user_id
  LEFT JOIN dbo.exception_windows ew ON ew.id = s.exception_window_id
`;

/** Column list used when the exception_windows migration (022) has not run yet. */
const SELECT_SUBMISSION_WITHOUT_EXCEPTION = `
  SELECT s.*, sc.name AS school_name,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS reviewed_by_name,
         CASE WHEN du.id IS NULL THEN NULL ELSE du.first_name + ' ' + du.last_name END AS deleted_by_name,
         CAST(NULL AS INT) AS exception_window_id,
         CAST(NULL AS NVARCHAR(120)) AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.users u ON u.id = s.reviewed_by_user_id
  LEFT JOIN dbo.users du ON du.id = s.deleted_by_user_id
`;

/** Column list used when the reviewed_at migration has not been applied yet. */
const SELECT_SUBMISSION_WITHOUT_REVIEW = `
  SELECT s.*, sc.name AS school_name,
         CAST(NULL AS DATETIME2(3)) AS reviewed_at,
         CAST(NULL AS INT) AS reviewed_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS reviewed_by_name,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         ew.name AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.exception_windows ew ON ew.id = s.exception_window_id
`;

/**
 * Column list used when the Recycle Bin migration (021) has not been applied
 * yet: the actor and reason read as NULL, the record still bins on deleted_at.
 */
const SELECT_SUBMISSION_WITHOUT_RECYCLE = `
  SELECT s.*, sc.name AS school_name,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS reviewed_by_name,
         CAST(NULL AS INT) AS deleted_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         CAST(NULL AS NVARCHAR(300)) AS delete_reason,
         ew.name AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.users u ON u.id = s.reviewed_by_user_id
  LEFT JOIN dbo.exception_windows ew ON ew.id = s.exception_window_id
`;

/**
 * Column list used when neither the reviewed_at (019) nor the Recycle Bin
 * (021) migrations have been applied yet.
 */
const SELECT_SUBMISSION_WITHOUT_REVIEW_OR_RECYCLE = `
  SELECT s.*, sc.name AS school_name,
         CAST(NULL AS DATETIME2(3)) AS reviewed_at,
         CAST(NULL AS INT) AS reviewed_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS reviewed_by_name,
         CAST(NULL AS INT) AS deleted_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         CAST(NULL AS NVARCHAR(300)) AS delete_reason,
         ew.name AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.exception_windows ew ON ew.id = s.exception_window_id
`;

/** Column list used when the exception_windows migration (022) has not run yet. */
const SELECT_SUBMISSION_WITHOUT_RECYCLE_OR_EXCEPTION = `
  SELECT s.*, sc.name AS school_name,
         CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS reviewed_by_name,
         CAST(NULL AS INT) AS deleted_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         CAST(NULL AS NVARCHAR(300)) AS delete_reason,
         CAST(NULL AS INT) AS exception_window_id,
         CAST(NULL AS NVARCHAR(120)) AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
  LEFT JOIN dbo.users u ON u.id = s.reviewed_by_user_id
`;

const SELECT_SUBMISSION_WITHOUT_REVIEW_OR_EXCEPTION = `
  SELECT s.*, sc.name AS school_name,
         CAST(NULL AS DATETIME2(3)) AS reviewed_at,
         CAST(NULL AS INT) AS reviewed_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS reviewed_by_name,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         CAST(NULL AS INT) AS exception_window_id,
         CAST(NULL AS NVARCHAR(120)) AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
`;

const SELECT_SUBMISSION_WITHOUT_ALL = `
  SELECT s.*, sc.name AS school_name,
         CAST(NULL AS DATETIME2(3)) AS reviewed_at,
         CAST(NULL AS INT) AS reviewed_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS reviewed_by_name,
         CAST(NULL AS INT) AS deleted_by_user_id,
         CAST(NULL AS NVARCHAR(200)) AS deleted_by_name,
         CAST(NULL AS NVARCHAR(300)) AS delete_reason,
         CAST(NULL AS INT) AS exception_window_id,
         CAST(NULL AS NVARCHAR(120)) AS exception_window_name,
         CAST(NULL AS NVARCHAR(80)) AS window_range_name
  FROM dbo.submissions s
  LEFT JOIN dbo.schools sc ON sc.id = s.school_id
`;

/**
 * Runs a SELECT against dbo.submissions, falling back to the column lists
 * that omit hand-applied migration columns (reviewed_at, the Recycle Bin
 * actor/reason) when those columns do not exist yet.
 */
async function selectSubmissions(
  build: (select: string) => { text: string; params: Record<string, string | number | boolean | null | Date | Buffer> }
): Promise<{ recordset: SubmissionRow[] }> {
  const variants = [
    SELECT_SUBMISSION,
    SELECT_SUBMISSION_WITHOUT_RANGE,
    SELECT_SUBMISSION_WITHOUT_EXCEPTION,
    SELECT_SUBMISSION_WITHOUT_RECYCLE,
    SELECT_SUBMISSION_WITHOUT_RECYCLE_OR_EXCEPTION,
    SELECT_SUBMISSION_WITHOUT_REVIEW,
    SELECT_SUBMISSION_WITHOUT_REVIEW_OR_EXCEPTION,
    SELECT_SUBMISSION_WITHOUT_REVIEW_OR_RECYCLE,
    SELECT_SUBMISSION_WITHOUT_ALL
  ];
  let lastError: unknown;
  for (const select of variants) {
    const { text, params } = build(select);
    try {
      return await query<SubmissionRow>(text, params);
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

/** Drops the test-record predicate from a WHERE clause (record_mode may not exist yet). */
function withoutRecordMode(clause: string): string {
  return clause.replace(/ AND \(s\.record_mode IS NULL OR s\.record_mode = 'production'\)/g, "");
}

/** Runs a selectSubmissions build, retrying without the record_mode predicate when the column is missing. */
async function selectSubmissionsWithMode<T>(
  clause: string,
  build: (clause: string) => Promise<T>
): Promise<T> {
  try {
    return await build(clause);
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    const fallback = withoutRecordMode(clause);
    if (fallback === clause) throw err;
    return build(fallback);
  }
}

function toApi(row: SubmissionRow) {
  return {
    id: row.id,
    publicId: row.public_id,
    schoolId: row.school_id,
    schoolName: row.school_name,
    schoolNameRaw: row.school_name_raw,
    schoolMatchMethod: row.school_match_method,
    schoolMatchConfidence: row.school_match_confidence === null ? null : Number(row.school_match_confidence),
    schoolYear: row.school_year,
    calendarType: row.calendar_type,
    calendarGroup: row.calendar_group,
    schoolLevel: row.school_level,
    studentFirstName: row.student_first_name,
    studentLastName: row.student_last_name,
    studentGradeLevel: row.student_grade_level,
    studentId: row.student_id,
    studentCanvasId: row.student_canvas_id,
    studentIdVerified: row.student_id_verified,
    studentIdCheckedAt: row.student_id_checked_at?.toISOString() ?? null,
    studentIdCheckError: row.student_id_check_error,
    parentName: row.parent_name,
    email: row.email,
    requestArea: row.request_area,
    homeroomTeacher: row.homeroom_teacher,
    isDuplicate: row.is_duplicate,
    duplicateOfId: row.duplicate_of_id,
    windowStatus: row.window_status,
    exceptionWindowId: row.exception_window_id ?? null,
    exceptionWindowName: row.exception_window_name ?? null,
    windowRangeId: row.window_range_id ?? null,
    windowRangeName: row.window_range_name ?? null,
    receivedAt: row.received_at.toISOString(),
    source: row.source,
    score: row.score === null ? null : Number(row.score),
    scoreNote: row.score_note,
    qualified: row.qualified,
    qualifiedAt: row.qualified_at?.toISOString() ?? null,
    parentPermission: row.parent_permission,
    ssaFolder: row.ssa_folder,
    currentPlacement: row.current_placement,
    additionalInformation: row.additional_information,
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    reviewedByUserId: row.reviewed_by_user_id ?? null,
    reviewedByName: row.reviewed_by_name ?? null,
    recordMode: isTestRecord(row) ? "test" : "production",
    deletedAt: row.deleted_at?.toISOString() ?? null,
    deletedByUserId: row.deleted_by_user_id ?? null,
    deletedByName: row.deleted_by_name ?? null,
    deleteReason: row.delete_reason ?? null,
    rowVersion: row.row_version.toString("base64"),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

export type SubmissionApi = ReturnType<typeof toApi>;

async function loadSubmission(id: number): Promise<SubmissionRow> {
  const result = await selectSubmissions((select) => ({
    text: `${select} WHERE s.id = @id AND s.deleted_at IS NULL`,
    params: { id }
  }));
  const row = result.recordset[0];
  if (!row) {
    // A binned record is not "missing": say it is in the Recycle Bin so a
    // notification or stale link explains itself.
    const binned = await query<{ id: number }>(
      `SELECT id FROM dbo.submissions WHERE id = @id AND deleted_at IS NOT NULL`,
      { id }
    );
    if (binned.recordset[0]) {
      throw new HttpError(404, "IN_RECYCLE_BIN", "This submission is in the Recycle Bin.");
    }
    throw new HttpError(404, "NOT_FOUND", "Submission not found.");
  }
  return row;
}

/** A record that is in the Recycle Bin (deleted_at IS NOT NULL). */
async function loadDeletedSubmission(id: number): Promise<SubmissionRow> {
  const result = await selectSubmissions((select) => ({
    text: `${select} WHERE s.id = @id AND s.deleted_at IS NOT NULL`,
    params: { id }
  }));
  const row = result.recordset[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Submission is not in the Recycle Bin.");
  return row;
}

/** True when the caller is SSA staff or an SSA administrator. */
function isSsa(auth: { role: string }): boolean {
  return auth.role === "ssa_admin" || auth.role === "ssa_staff";
}

/** School staff may only touch their own school. */
function assertScope(row: SubmissionRow, req: Request): void {
  if (!canAccessSchool(req.auth!, row.school_id)) {
    throw new HttpError(403, "OUT_OF_SCOPE", "You can only access your own school.");
  }
  // Test records are hidden from everyone except SSA administrators, including
  // when reached directly by id (a link, a notification, a stale tab).
  if (isTestRecord(row) && !canSeeTestRecords(req.auth!)) {
    throw new HttpError(404, "NOT_FOUND", "Submission not found.");
  }
}

// ---------------------------------------------------------------------------
// GET /api/submissions
// ---------------------------------------------------------------------------
submissionsRouter.get("/", async (req, res, next) => {
  try {
    const auth = req.auth!;
    // SSA staff/admins default to 50 rows per page; school staff to 25.
    const { limit, offset } = pagination(req, isSsa(auth) ? 50 : 25, 100);
    const where: string[] = ["s.deleted_at IS NULL"];
    const params: Record<string, string | number | boolean> = {};

    // Test records are hidden from everyone except SSA administrators, who may
    // also hide them explicitly with testRecords=exclude.
    const modeFilter = recordModeFilter(auth);
    if (modeFilter) where.push(modeFilter);
    else if (req.query["testRecords"] === "exclude") {
      where.push("(s.record_mode IS NULL OR s.record_mode = 'production')");
    }

    // School scoping is enforced here, not in the UI.
    if (auth.role === "school_staff") {
      where.push("s.school_id = @scopeSchool");
      params["scopeSchool"] = auth.schoolId ?? -1;
    } else if (typeof req.query["schoolId"] === "string" && req.query["schoolId"]) {
      where.push("s.school_id = @schoolId");
      params["schoolId"] = Number(req.query["schoolId"]);
    }

    if (typeof req.query["schoolYear"] === "string" && req.query["schoolYear"]) {
      where.push("s.school_year = @schoolYear");
      params["schoolYear"] = req.query["schoolYear"];
    }
    if (typeof req.query["requestArea"] === "string" && req.query["requestArea"]) {
      where.push("s.request_area = @requestArea");
      params["requestArea"] = req.query["requestArea"];
    }
    if (typeof req.query["calendarType"] === "string" && req.query["calendarType"]) {
      const value = req.query["calendarType"];
      if (value === "track4") where.push("s.calendar_group = 'track4'");
      else if (value === "traditional") where.push("s.calendar_group = 'standard'");
      else {
        where.push("s.calendar_type = @calendarType");
        params["calendarType"] = value;
      }
    }
    if (typeof req.query["grade"] === "string" && req.query["grade"]) {
      where.push("s.student_grade_level = @grade");
      params["grade"] = req.query["grade"];
    }
    if (typeof req.query["windowStatus"] === "string" && req.query["windowStatus"]) {
      where.push("s.window_status = @windowStatus");
      params["windowStatus"] = req.query["windowStatus"];
    }
    if (req.query["flagged"] === "true") {
      where.push("(s.window_status = 'outside' OR s.is_duplicate = 1 OR s.school_id IS NULL)");
    }
    // The Needs Review tile: flagged and not yet acknowledged. Matches the
    // summary count, which excludes reviewed rows.
    if (req.query["flagged"] === "needs-review") {
      where.push("((s.window_status = 'outside' OR s.school_id IS NULL) AND s.reviewed_at IS NULL)");
    }
    if (req.query["reviewed"] === "true") where.push("s.reviewed_at IS NOT NULL");
    if (req.query["reviewed"] === "false") where.push("s.reviewed_at IS NULL");
    if (req.query["duplicates"] === "true") where.push("s.is_duplicate = 1");
    if (req.query["qualified"] === "yes") where.push("s.qualified = 'yes'");
    if (req.query["qualified"] === "no") where.push("s.qualified = 'no'");
    if (req.query["qualified"] === "pending") where.push("s.qualified IS NULL");
    if (typeof req.query["q"] === "string" && req.query["q"].trim()) {
      where.push(
        "(s.student_first_name LIKE @q OR s.student_last_name LIKE @q OR s.student_id LIKE @q OR s.parent_name LIKE @q OR s.email LIKE @q OR s.public_id LIKE @q)"
      );
      params["q"] = `%${req.query["q"].trim()}%`;
    }

    const clause = where.join(" AND ");
    const sortColumn =
      req.query["sort"] === "student"
        ? "s.student_last_name"
        : req.query["sort"] === "school"
          ? "sc.name"
          : "s.received_at";
    const direction = req.query["dir"] === "asc" ? "ASC" : "DESC";

    const pageRows = async (whereClause: string, selectClause: string) => {
      const total = await query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM dbo.submissions s LEFT JOIN dbo.schools sc ON sc.id = s.school_id WHERE ${whereClause}`,
        params
      );
      const rows = await query<SubmissionRow>(
        `${selectClause} WHERE ${whereClause} ORDER BY ${sortColumn} ${direction}, s.id DESC
         OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
        { ...params, offset, limit }
      );
      return { total: total.recordset[0]?.n ?? 0, rows: rows.recordset };
    };

    let result: { total: number; rows: SubmissionRow[] };
    try {
      result = await pageRows(clause, SELECT_SUBMISSION);
    } catch (err) {
      // reviewed_at and the Recycle Bin columns are added by hand-applied
      // migrations: degrade gracefully when either is missing.
      if (!isMissingColumnError(err)) throw err;
      const withoutReview = clause.replace(/s\.reviewed_at/g, "NULL");
      const withoutReviewAndMode = withoutRecordMode(withoutReview);
      const pageRowsWithMode = async (whereClause: string, selectClause: string) => {
        try {
          return await pageRows(whereClause, selectClause);
        } catch (err2) {
          if (!isMissingColumnError(err2)) throw err2;
          const fallback = withoutRecordMode(whereClause);
          if (fallback === whereClause) throw err2;
          return pageRows(fallback, selectClause);
        }
      };
      try {
        result = await pageRowsWithMode(clause, SELECT_SUBMISSION_WITHOUT_RECYCLE);
      } catch (err2) {
        if (!isMissingColumnError(err2)) throw err2;
        try {
          result = await pageRowsWithMode(withoutReview, SELECT_SUBMISSION_WITHOUT_REVIEW);
        } catch (err3) {
          if (!isMissingColumnError(err3)) throw err3;
          result = await pageRows(withoutReviewAndMode, SELECT_SUBMISSION_WITHOUT_REVIEW_OR_RECYCLE);
        }
      }
    }

    res.json({
      submissions: result.rows.map(toApi),
      total: result.total,
      page: Math.floor(offset / limit) + 1,
      limit
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/summary — tiles for the grid header
// ---------------------------------------------------------------------------
interface SummaryCounts {
  total: number;
  qualified: number;
  awaiting: number;
  flagged: number;
  reviewed: number;
  duplicates: number;
}

/**
 * Tile counts. `flagged` is the "Needs Review" count: flagged and not yet
 * reviewed. `reviewed` is the acknowledged subset (flagged and reviewed).
 *
 * The reviewed_at column is added by a hand-applied migration, so if it is
 * missing the query falls back to treating every row as not reviewed.
 */
async function summaryCounts(
  clause: string,
  params: Record<string, string | number>
): Promise<{ recordset: Array<SummaryCounts> }> {
  const text = (reviewedColumn: boolean) => `
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN qualified = 'yes' THEN 1 ELSE 0 END) AS qualified,
             SUM(CASE WHEN qualified IS NULL THEN 1 ELSE 0 END) AS awaiting,
             SUM(CASE WHEN ${
               reviewedColumn
                 ? "(window_status = 'outside' OR school_id IS NULL) AND reviewed_at IS NULL"
                 : "window_status = 'outside' OR school_id IS NULL"
             } THEN 1 ELSE 0 END) AS flagged,
             ${
               reviewedColumn
                 ? "SUM(CASE WHEN (window_status = 'outside' OR school_id IS NULL) AND reviewed_at IS NOT NULL THEN 1 ELSE 0 END)"
                 : "0"
             } AS reviewed,
             SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END) AS duplicates
      FROM dbo.submissions WHERE ${clause}
      `;
  try {
    return await query<SummaryCounts>(text(true), params);
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    return query<SummaryCounts>(text(false), params);
  }
}

interface SparklineRow {
  week_start: Date;
  total: number;
  qualified: number;
  awaiting: number;
  week_flagged: number;
}

/**
 * Weekly series for the tile sparklines: one point per week (Monday-aligned)
 * from the earliest submission to the latest, with empty weeks filled as 0.
 * Same filters as the summary counts (school scope + school year).
 */
async function summarySparklines(
  clause: string,
  params: Record<string, string | number>
): Promise<{ weeks: string[]; total: number[]; qualified: number[]; awaiting: number[]; flagged: number[] }> {
  const text = (reviewedColumn: boolean) => `
      SELECT DATEADD(day, DATEDIFF(day, '19000101', received_at) / 7 * 7, '19000101') AS week_start,
             COUNT(*) AS total,
             SUM(CASE WHEN qualified = 'yes' THEN 1 ELSE 0 END) AS qualified,
             SUM(CASE WHEN qualified IS NULL THEN 1 ELSE 0 END) AS awaiting,
             SUM(CASE WHEN ${
               reviewedColumn
                 ? "(window_status = 'outside' OR school_id IS NULL) AND reviewed_at IS NULL"
                 : "window_status = 'outside' OR school_id IS NULL"
             } THEN 1 ELSE 0 END) AS week_flagged
      FROM dbo.submissions WHERE ${clause}
      GROUP BY DATEADD(day, DATEDIFF(day, '19000101', received_at) / 7 * 7, '19000101')
      ORDER BY week_start ASC
      `;
  let rows: SparklineRow[];
  try {
    rows = (await query<SparklineRow>(text(true), params)).recordset;
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    rows = (await query<SparklineRow>(text(false), params)).recordset;
  }
  // Ignore rows without a valid week_start (defensive: a mocked/partial row).
  rows = rows.filter((r) => r.week_start instanceof Date && !Number.isNaN(r.week_start.getTime()));
  if (rows.length === 0) {
    return { weeks: [], total: [], qualified: [], awaiting: [], flagged: [] };
  }
  // Fill gaps between the first and last week so the line shows the trend.
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const byWeek = new Map<number, SparklineRow>();
  for (const r of rows) byWeek.set(r.week_start.getTime(), r);
  const first = rows[0]!.week_start.getTime();
  const last = rows[rows.length - 1]!.week_start.getTime();
  const weeks: string[] = [];
  const total: number[] = [];
  const qualified: number[] = [];
  const awaiting: number[] = [];
  const flagged: number[] = [];
  for (let t = first; t <= last; t += weekMs) {
    const r = byWeek.get(t);
    weeks.push(new Date(t).toISOString().slice(0, 10));
    total.push(r?.total ?? 0);
    qualified.push(r?.qualified ?? 0);
    awaiting.push(r?.awaiting ?? 0);
    flagged.push(r?.week_flagged ?? 0);
  }
  return { weeks, total, qualified, awaiting, flagged };
}

submissionsRouter.get("/summary", async (req, res, next) => {
  try {
    const auth = req.auth!;
    const schoolYear = typeof req.query["schoolYear"] === "string" ? req.query["schoolYear"] : null;
    const params: Record<string, string | number> = {};
    const where: string[] = ["deleted_at IS NULL"];
    const modeFilter = recordModeFilter(auth, "submissions");
    if (modeFilter) where.push(modeFilter);
    if (auth.role === "school_staff") {
      where.push("school_id = @scopeSchool");
      params["scopeSchool"] = auth.schoolId ?? -1;
    }
    if (schoolYear) {
      where.push("school_year = @schoolYear");
      params["schoolYear"] = schoolYear;
    }
    const clause = where.join(" AND ");
    // record_mode (026) may not exist yet: retry without the test-record
    // predicate so the page still loads before the migration runs.
    const withoutMode = clause.replace(/ AND \(submissions\.record_mode IS NULL OR submissions\.record_mode = 'production'\)/g, "");
    const run = async <T>(fn: (c: string) => Promise<T>): Promise<T> => {
      try {
        return await fn(clause);
      } catch (err) {
        if (!isMissingColumnError(err)) throw err;
        if (withoutMode === clause) throw err;
        return fn(withoutMode);
      }
    };
    const result = await run((c) => summaryCounts(c, params));
    const row = result.recordset[0];
    // The Recycle Bin count is SSA-only (it spans every school's binned rows).
    let deleted = 0;
    if (isSsa(auth)) {
      const deletedResult = await query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM dbo.submissions WHERE deleted_at IS NOT NULL${
          schoolYear ? " AND school_year = @schoolYear" : ""
        }`,
        schoolYear ? { schoolYear } : {}
      );
      deleted = deletedResult.recordset[0]?.n ?? 0;
    }
    const sparklines = await run((c) => summarySparklines(c, params));
    res.json({
      total: row?.total ?? 0,
      qualified: row?.qualified ?? 0,
      awaiting: row?.awaiting ?? 0,
      flagged: row?.flagged ?? 0,
      reviewed: row?.reviewed ?? 0,
      duplicates: row?.duplicates ?? 0,
      deleted,
      sparklines
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/recycle-bin/attachments — deleted attachments (SSA staff only)
// ---------------------------------------------------------------------------
submissionsRouter.get(
  "/recycle-bin/attachments",
  requireRole("ssa_admin", "ssa_staff"),
  async (req, res, next) => {
    try {
      const { limit, offset } = pagination(req, 25, 100);
      const { rows, total } = await listDeletedAttachments(limit, offset);
      // Test records are hidden from everyone except SSA administrators.
      let visible = rows;
      let visibleTotal = total;
      if (!canSeeTestRecords(req.auth!)) {
        const hidden = new Set(await deletedAttachmentIdsForTestRecords().catch(() => [] as number[]));
        visible = rows.filter((r) => !hidden.has(r.id));
        visibleTotal = Math.max(0, total - hidden.size);
      }
      res.json({
        attachments: visible.map(toAttachmentMeta),
        total: visibleTotal,
        page: Math.floor(offset / limit) + 1,
        limit
      });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// GET /api/submissions/recycle-bin — deleted submissions (SSA staff only)
// ---------------------------------------------------------------------------
submissionsRouter.get("/recycle-bin", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const { limit, offset } = pagination(req, 25, 100);
    const where: string[] = ["s.deleted_at IS NOT NULL"];
    const params: Record<string, string | number | boolean> = {};

    // Test records are hidden from everyone except SSA administrators.
    const modeFilter = recordModeFilter(req.auth!);
    if (modeFilter) where.push(modeFilter);

    if (typeof req.query["schoolId"] === "string" && req.query["schoolId"]) {
      where.push("s.school_id = @schoolId");
      params["schoolId"] = Number(req.query["schoolId"]);
    }
    if (typeof req.query["schoolYear"] === "string" && req.query["schoolYear"]) {
      where.push("s.school_year = @schoolYear");
      params["schoolYear"] = req.query["schoolYear"];
    }
    if (typeof req.query["requestArea"] === "string" && req.query["requestArea"]) {
      where.push("s.request_area = @requestArea");
      params["requestArea"] = req.query["requestArea"];
    }
    if (typeof req.query["q"] === "string" && req.query["q"].trim()) {
      where.push(
        "(s.student_first_name LIKE @q OR s.student_last_name LIKE @q OR s.student_id LIKE @q OR s.parent_name LIKE @q OR s.email LIKE @q OR s.public_id LIKE @q)"
      );
      params["q"] = `%${req.query["q"].trim()}%`;
    }

    const clause = where.join(" AND ");
    const total = await selectSubmissionsWithMode(clause, (c) =>
      query<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.submissions s WHERE ${c}`, params)
    );
    const rows = await selectSubmissionsWithMode(clause, (c) =>
      selectSubmissions((select) => ({
        text: `${select} WHERE ${c} ORDER BY s.deleted_at DESC, s.id DESC
         OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
        params: { ...params, offset, limit }
      }))
    );

    res.json({
      submissions: rows.recordset.map(toApi),
      total: total.recordset[0]?.n ?? 0,
      page: Math.floor(offset / limit) + 1,
      limit
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/export.csv
// ---------------------------------------------------------------------------
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Shared WHERE clause for exports: same filters as the submissions grid
 * (school-scoped, school year, school, area, calendar, grade, status, flag,
 * search). Never interpolates user input — everything is parameterized.
 */
function exportWhere(req: Request): { clause: string; params: Record<string, string | number> } {
  const auth = req.auth!;
  const params: Record<string, string | number> = {};
  const where: string[] = ["s.deleted_at IS NULL"];
  // Test records are hidden from everyone except SSA administrators, who may
  // also hide them explicitly with testRecords=exclude.
  const modeFilter = recordModeFilter(auth);
  if (modeFilter) where.push(modeFilter);
  else if (req.query["testRecords"] === "exclude") {
    where.push("(s.record_mode IS NULL OR s.record_mode = 'production')");
  }
  if (auth.role === "school_staff") {
    where.push("s.school_id = @scopeSchool");
    params["scopeSchool"] = auth.schoolId ?? -1;
  } else if (typeof req.query["schoolId"] === "string" && req.query["schoolId"]) {
    where.push("s.school_id = @schoolId");
    params["schoolId"] = Number(req.query["schoolId"]);
  }
  if (typeof req.query["schoolYear"] === "string" && req.query["schoolYear"]) {
    where.push("s.school_year = @schoolYear");
    params["schoolYear"] = req.query["schoolYear"];
  }
  if (typeof req.query["requestArea"] === "string" && req.query["requestArea"]) {
    where.push("s.request_area = @requestArea");
    params["requestArea"] = req.query["requestArea"];
  }
  if (typeof req.query["calendarType"] === "string" && req.query["calendarType"]) {
    const value = req.query["calendarType"];
    if (value === "track4") where.push("s.calendar_group = 'track4'");
    else if (value === "traditional") where.push("s.calendar_group = 'standard'");
    else {
      where.push("s.calendar_type = @calendarType");
      params["calendarType"] = value;
    }
  }
  if (typeof req.query["grade"] === "string" && req.query["grade"]) {
    where.push("s.student_grade_level = @grade");
    params["grade"] = req.query["grade"];
  }
  if (req.query["qualified"] === "yes") where.push("s.qualified = 'yes'");
  if (req.query["qualified"] === "no") where.push("s.qualified = 'no'");
  if (req.query["qualified"] === "pending") where.push("s.qualified IS NULL");
  if (req.query["flagged"] === "true") {
    where.push("(s.window_status = 'outside' OR s.is_duplicate = 1 OR s.school_id IS NULL)");
  }
  if (req.query["flagged"] === "needs-review") {
    where.push("((s.window_status = 'outside' OR s.school_id IS NULL) AND s.reviewed_at IS NULL)");
  }
  if (req.query["reviewed"] === "true") where.push("s.reviewed_at IS NOT NULL");
  if (req.query["reviewed"] === "false") where.push("s.reviewed_at IS NULL");
  if (req.query["duplicates"] === "true") where.push("s.is_duplicate = 1");
  if (typeof req.query["q"] === "string" && req.query["q"].trim()) {
    where.push(
      "(s.student_first_name LIKE @q OR s.student_last_name LIKE @q OR s.student_id LIKE @q OR s.parent_name LIKE @q OR s.email LIKE @q OR s.public_id LIKE @q)"
    );
    params["q"] = `%${req.query["q"].trim()}%`;
  }
  return { clause: where.join(" AND "), params };
}

submissionsRouter.get("/export.csv", async (req, res, next) => {
  try {
    const { clause, params } = exportWhere(req);
    const rows = await selectSubmissionsWithMode(clause, (c) =>
      selectSubmissions((select) => ({
        text: `${select} WHERE ${c} ORDER BY s.received_at DESC`,
        params
      }))
    );

    const header = [
      "Public ID",
      "School",
      "School Year",
      "Calendar",
      "Grade",
      "Student Last",
      "Student First",
      "Student ID",
      "ID Verified",
      "Parent",
      "Email",
      "Request Area",
      "Homeroom",
      "Received",
      "Window",
      "Duplicate",
      "Score",
      "Score Note",
      "Qualified",
      "Printed Parent Permission Letter",
      "SSA Folder",
      "Next Placement",
      "Additional Information"
    ];
    const lines = [header.map(csvCell).join(",")];
    for (const row of rows.recordset) {
      lines.push(
        [
          row.public_id,
          row.school_name ?? row.school_name_raw,
          row.school_year,
          row.calendar_type,
          row.student_grade_level,
          row.student_last_name,
          row.student_first_name,
          row.student_id,
          row.student_id_verified,
          row.parent_name,
          row.email,
          row.request_area,
          row.homeroom_teacher,
          row.received_at.toISOString(),
          row.window_status,
          row.is_duplicate ? "yes" : "no",
          row.score === null ? "" : `${row.score}`,
          row.score_note ?? "",
          row.qualified ?? "",
          row.parent_permission ?? "",
          row.ssa_folder ?? "",
          row.current_placement,
          row.additional_information
        ]
          .map(csvCell)
          .join(",")
      );
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="ssa-submissions-${stamp}.csv"`);
    res.send("\uFEFF" + lines.join("\r\n"));
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/export.pdf — the current filtered grid, landscape
// ---------------------------------------------------------------------------
submissionsRouter.get("/export.pdf", async (req, res, next) => {
  try {
    const { clause, params } = exportWhere(req);
    const rows = await selectSubmissionsWithMode(clause, (c) =>
      selectSubmissions((select) => ({
        text: `${select} WHERE ${c} ORDER BY s.received_at DESC`,
        params
      }))
    );

    const pdf = new PdfBuilder();
    const pageWidth = 842;
    const pageHeight = 595;
    const margin = 28;
    const columns: Array<{ label: string; width: number; value: (r: SubmissionRow) => string }> = [
      { label: "Public ID", width: 92, value: (r) => r.public_id },
      { label: "School", width: 132, value: (r) => r.school_name ?? r.school_name_raw },
      { label: "Student", width: 92, value: (r) => `${r.student_last_name}, ${r.student_first_name}` },
      { label: "Student ID", width: 64, value: (r) => r.student_id },
      { label: "Grade", width: 34, value: (r) => r.student_grade_level ?? "" },
      { label: "Calendar", width: 66, value: (r) => r.calendar_type },
      { label: "Area", width: 34, value: (r) => r.request_area },
      { label: "Received", width: 60, value: (r) => r.received_at.toISOString().slice(0, 10) },
      { label: "Status", width: 62, value: (r) => (r.school_id === null ? "No school" : r.is_duplicate ? "Duplicate" : r.window_status === "outside" ? "Outside" : r.qualified === "yes" ? "Qualified" : r.qualified === "no" ? "Not qualified" : "Pending") },
      { label: "Qualified", width: 50, value: (r) => r.qualified ?? "Pending" },
      { label: "Permission", width: 56, value: (r) => r.parent_permission ?? "Pending" }
    ];
    const rowHeight = 15;
    const headerHeight = 18;
    const usableWidth = pageWidth - margin * 2;
    const scale = usableWidth / columns.reduce((sum, c) => sum + c.width, 0);

    let page = pdf.addPage(pageWidth, pageHeight);
    let y = margin;

    const drawHeader = () => {
      pdf.text(page, margin, y + 10, "SSA Acceleration — Submissions", 12, true);
      y += 18;
      pdf.rect(page, margin, y, usableWidth, headerHeight);
      let x = margin;
      for (const col of columns) {
        const w = col.width * scale;
        pdf.text(page, x + 3, y + 12, truncate(col.label, w - 6, 7.5), 7.5, true);
        x += w;
      }
      y += headerHeight;
    };
    drawHeader();

    for (const row of rows.recordset) {
      if (y + rowHeight > pageHeight - margin - 12) {
        pdf.text(page, margin, pageHeight - margin, "Page", 7, false, "0.5 0.5 0.5 rg");
        page = pdf.addPage(pageWidth, pageHeight);
        y = margin;
        drawHeader();
      }
      pdf.line(page, margin, y + rowHeight, margin + usableWidth, y + rowHeight, 0.3);
      let x = margin;
      for (const col of columns) {
        const w = col.width * scale;
        pdf.text(page, x + 3, y + 10.5, truncate(col.value(row), w - 6, 7.5), 7.5);
        x += w;
      }
      y += rowHeight;
    }
    pdf.text(page, margin, pageHeight - margin, `${rows.recordset.length} submission(s)`, 7, false, "0.5 0.5 0.5 rg");

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="ssa-submissions-${stamp}.pdf"`);
    res.send(pdf.toBuffer());
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/:id/export.pdf — one-page record sheet
// ---------------------------------------------------------------------------
submissionsRouter.get("/:id/export.pdf", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const comments = await query<{ author_label: string; body: string; created_at: Date }>(
      `SELECT author_label, body, created_at FROM dbo.submission_comments WHERE submission_id = @id ORDER BY created_at ASC`,
      { id: row.id }
    );

    const pdf = new PdfBuilder();
    const page = pdf.addPage(595, 842);
    const margin = 40;
    let y = margin;

    pdf.text(page, margin, y + 14, "SSA Acceleration — Submission Record", 15, true);
    y += 26;
    pdf.text(page, margin, y + 10, row.public_id, 11, true);
    y += 18;
    pdf.line(page, margin, y, 595 - margin, y);
    y += 14;

    const fields: Array<[string, string]> = [
      ["Student", `${row.student_first_name} ${row.student_last_name}`],
      ["Student ID", row.student_id],
      ["ID verified", row.student_id_verified],
      ["Grade", row.student_grade_level ?? "—"],
      ["School", row.school_name ?? row.school_name_raw],
      ["School year", row.school_year],
      ["Calendar", row.calendar_type],
      ["Request area", row.request_area],
      ["Parent", row.parent_name],
      ["Email", row.email],
      ["Homeroom teacher", row.homeroom_teacher ?? "—"],
      ["Received", row.received_at.toISOString()],
      ["Window", row.window_status],
      ["Duplicate", row.is_duplicate ? "yes" : "no"],
      ["Score", row.score === null ? "—" : `${row.score}%`],
      ["Score note", row.score_note ?? "—"],
      ["Qualified", row.qualified ?? "Pending"],
      ["Parent permission", row.parent_permission ?? "Pending"],
      ["SSA folder", row.ssa_folder ?? "Pending"],
      ["Current placement", row.current_placement ?? "—"],
      ["Additional information", row.additional_information ?? "—"]
    ];
    for (const [label, value] of fields) {
      pdf.text(page, margin, y, label, 8.5, true, "0.45 0.5 0.55 rg");
      pdf.text(page, margin + 150, y, truncate(String(value), 370, 9), 9);
      y += 15;
    }

    y += 8;
    pdf.line(page, margin, y, 595 - margin, y);
    y += 16;
    pdf.text(page, margin, y, "Comments", 10, true);
    y += 14;
    if (comments.recordset.length === 0) {
      pdf.text(page, margin, y, "No comments.", 8.5, false, "0.5 0.5 0.5 rg");
    }
    for (const c of comments.recordset) {
      if (y > 800) break;
      pdf.text(page, margin, y, `${c.created_at.toISOString().slice(0, 16).replace("T", " ")} · ${c.author_label}`, 8, true);
      y += 12;
      pdf.text(page, margin + 10, y, truncate(c.body, 480, 8.5), 8.5);
      y += 16;
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="ssa-${row.public_id}.pdf"`);
    res.send(pdf.toBuffer());
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/years — years that have data (for the Spring selector)
// ---------------------------------------------------------------------------
submissionsRouter.get("/years", async (req, res, next) => {
  try {
    const auth = req.auth!;
    const params: Record<string, number> = {};
    let clause = "deleted_at IS NULL";
    const modeFilter = recordModeFilter(auth, "submissions");
    if (modeFilter) clause += ` AND ${modeFilter}`;
    if (auth.role === "school_staff") {
      clause += " AND school_id = @scopeSchool";
      params["scopeSchool"] = auth.schoolId ?? -1;
    }
    const rows = await selectSubmissionsWithMode(clause, (c) =>
      query<{ school_year: string }>(
        `SELECT DISTINCT school_year FROM dbo.submissions WHERE ${c} ORDER BY school_year DESC`,
        params
      )
    );
    res.json({ years: rows.recordset.map((r) => r.school_year) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/share-recipients — who the caller may share with
// ---------------------------------------------------------------------------
interface ShareRecipientRow {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  role: "ssa_admin" | "ssa_staff" | "school_staff";
  school_id: number | null;
  school_name: string | null;
}

submissionsRouter.get("/share-recipients", async (req, res, next) => {
  try {
    const auth = req.auth!;
    const params: Record<string, string | number> = { callerId: auth.userId };
    const where: string[] = ["u.status = 'active'", "u.id <> @callerId"];
    if (auth.role === "school_staff") {
      // Own school's staff, plus SSA admins and SSA staff.
      where.push("(u.school_id = @scopeSchool OR u.role IN ('ssa_admin', 'ssa_staff'))");
      params["scopeSchool"] = auth.schoolId ?? -1;
    }
    if (typeof req.query["q"] === "string" && req.query["q"].trim()) {
      where.push("(u.email LIKE @q OR u.first_name LIKE @q OR u.last_name LIKE @q)");
      params["q"] = `%${req.query["q"].trim()}%`;
    }
    const rows = await query<ShareRecipientRow>(
      `SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.school_id, s.name AS school_name
       FROM dbo.users u
       LEFT JOIN dbo.schools s ON s.id = u.school_id
       WHERE ${where.join(" AND ")}
       ORDER BY u.last_name ASC, u.first_name ASC`,
      params
    );
    const users = rows.recordset
      .filter((u) =>
        canShareWith(
          { userId: auth.userId, role: auth.role, schoolId: auth.schoolId },
          { id: u.id, role: u.role, schoolId: u.school_id, status: "active" }
        )
      )
      .map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.first_name,
        lastName: u.last_name,
        role: u.role,
        schoolId: u.school_id,
        schoolName: u.school_name
      }));
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/submissions/:id/share — send the record to other staff as an
// in-app notification
// ---------------------------------------------------------------------------
submissionsRouter.post("/:id/share", validateBody(shareSubmissionSchema), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const body = req.body as { recipientIds: number[]; note?: string };
    const submission = await loadSubmission(parseIdParam(req));
    assertScope(submission, req);

    const targets = await query<{
      id: number;
      role: "ssa_admin" | "ssa_staff" | "school_staff";
      school_id: number | null;
      status: string;
    }>(
      `SELECT id, role, school_id, status FROM dbo.users WHERE id IN (${body.recipientIds
        .map((_, i) => `@r${i}`)
        .join(", ")})`,
      Object.fromEntries(body.recipientIds.map((id, i) => [`r${i}`, id]))
    );
    const found = new Map(targets.recordset.map((t) => [t.id, t]));
    const caller = { userId: auth.userId, role: auth.role, schoolId: auth.schoolId };
    for (const id of body.recipientIds) {
      const target = found.get(id);
      if (!target) throw new HttpError(422, "UNKNOWN_RECIPIENT", "One of the recipients no longer exists.");
      if (
        !canShareWith(caller, {
          id: target.id,
          role: target.role,
          schoolId: target.school_id,
          status: target.status
        })
      ) {
        throw new HttpError(403, "OUT_OF_SCOPE", "You can only share with staff at your school and SSA admins.");
      }
    }

    const sharerName = `${auth.firstName} ${auth.lastName}`.trim();
    await insertForUsers(body.recipientIds, {
      type: "submission_shared",
      title: "Submission shared with you",
      body: shareNotificationBody(sharerName, body.note),
      linkPath: submissionLinkPath(submission.id),
      submissionId: submission.id,
      createdByUserId: auth.userId
    });

    await audit(
      {
        actorUserId: auth.userId,
        actorLabel: auth.email,
        action: "submission.shared",
        entityType: "submission",
        entityId: submission.id,
        after: { publicId: submission.public_id, recipientIds: body.recipientIds, note: body.note ?? null },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for submission share")
    );

    res.status(201).json({ shared: body.recipientIds.length });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/submissions — manual entry (SSA staff, or school staff for their
// own school)
// ---------------------------------------------------------------------------
submissionsRouter.post("/", requireRole("ssa_admin", "ssa_staff", "school_staff"), validateBody(manualSubmissionSchema), async (req, res, next) => {
  try {
    const body = req.body as ManualSubmission;
    const auth = req.auth!;
    if (auth.role === "school_staff" && body.schoolId !== auth.schoolId) {
      throw new HttpError(403, "OUT_OF_SCOPE", "You can only add submissions for your own school.");
    }
    const school = await query<{ id: number; name: string }>(
      `SELECT id, name FROM dbo.schools WHERE id = @id`,
      { id: body.schoolId }
    );
    const schoolRow = school.recordset[0];
    if (!schoolRow) throw new HttpError(422, "INVALID_SCHOOL", "Choose a school from the list.");

    const result = await createSubmission(
      {
        email: body.email,
        parentName: body.parentName,
        schoolName: schoolRow.name,
        calendarType: body.calendarType,
        schoolLevel: body.schoolLevel ?? null,
        studentFirstName: body.studentFirstName,
        studentLastName: body.studentLastName,
        studentId: body.studentId,
        studentGradeLevel: body.studentGradeLevel ?? null,
        homeroomTeacher: body.homeroomTeacher ?? null,
        requestArea: body.requestArea
      },
      {
        source: "manual",
        createdByUserId: req.auth!.userId,
        schoolId: schoolRow.id,
        schoolMatchMethod: "manual",
        schoolNameRaw: schoolRow.name,
        // Only an SSA administrator may create a test record. Test mode (Settings)
        // marks every new manual submission as test; the checkbox can override.
        recordMode:
          canSeeTestRecords(auth) && (body.testRecord ?? (await isTestModeEnabled())) ? "test" : "production"
      }
    );

    // Honour the year the staff member chose rather than the active year.
    if (result.schoolYear !== body.schoolYear) {
      await query(`UPDATE dbo.submissions SET school_year = @year WHERE id = @id`, {
        id: result.id,
        year: body.schoolYear
      });
    }

    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "submission.created",
        entityType: "submission",
        entityId: result.id,
        after: { publicId: result.publicId, school: schoolRow.name, studentId: body.studentId },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for manual submission")
    );

    const row = await loadSubmission(result.id);
    res.status(201).json({ submission: toApi(row) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/:id
// ---------------------------------------------------------------------------
submissionsRouter.get("/:id", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const comments = await query<{
      id: number;
      user_id: number | null;
      author_label: string;
      body: string;
      event_type: string;
      created_at: Date;
    }>(
      `SELECT id, user_id, author_label, body, event_type, created_at FROM dbo.submission_comments
       WHERE submission_id = @id ORDER BY created_at ASC, id ASC`,
      { id: row.id }
    );
    const attachments = await listAttachments(row.id);
    res.json({
      submission: toApi(row),
      comments: comments.recordset.map((c) => ({
        id: c.id,
        userId: c.user_id,
        author: c.author_label,
        body: c.body,
        eventType: c.event_type,
        createdAt: c.created_at.toISOString()
      })),
      attachments: attachments.map(toAttachmentMeta)
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Attachments (PDF) — stored in SQL Server (VARBINARY(MAX))
// ---------------------------------------------------------------------------

/** Sanitize a client-supplied file name: strip paths and control chars, cap length, ensure .pdf. */
function cleanAttachmentName(raw: string): string {
  const base = raw.replace(/[\\/]+/g, "/").split("/").pop() ?? "";
  let cleaned = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) cleaned += ch;
  }
  const trimmed = cleaned.trim().slice(0, 255);
  if (!trimmed) return "attachment.pdf";
  return /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
}

const PDF_MAGIC = Buffer.from("%PDF-", "ascii");

// GET /api/submissions/:id/attachments — metadata list (no bytes)
submissionsRouter.get("/:id/attachments", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const rows = await listAttachments(row.id);
    res.json({ attachments: rows.map(toAttachmentMeta) });
  } catch (err) {
    next(err);
  }
});

// POST /api/submissions/:id/attachments?name=<file>.pdf — upload one PDF
submissionsRouter.post(
  "/:id/attachments",
  raw({ type: "application/pdf", limit: "20mb" }),
  async (req, res, next) => {
    try {
      const row = await loadSubmission(parseIdParam(req));
      assertScope(row, req);
      const body = req.body as unknown;
      const content = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
      if (content.length === 0) {
        throw new HttpError(422, "VALIDATION_FAILED", "Choose a PDF file to upload.");
      }
      if (content.length > 20 * 1024 * 1024) {
        throw new HttpError(422, "FILE_TOO_LARGE", "Attachments must be 20 MB or smaller.");
      }
      if (!content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        throw new HttpError(422, "INVALID_FILE", "Only PDF files can be attached.");
      }
      const rawName = typeof req.query["name"] === "string" ? req.query["name"] : "attachment.pdf";
      const fileName = cleanAttachmentName(rawName);
      const actorLabel = `${req.auth!.firstName} ${req.auth!.lastName}`.trim() || req.auth!.email;
      const created = await insertAttachment({
        submissionId: row.id,
        fileName,
        contentType: "application/pdf",
        content,
        uploadedByUserId: req.auth!.userId,
        uploadedByLabel: actorLabel
      });
      await recordActivityEvent({
        submissionId: row.id,
        eventType: "attachment_added",
        body: attachmentAddedLabel(fileName, actorLabel)
      });
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "submission.attachment_added",
          entityType: "submission",
          entityId: row.id,
          after: { attachmentId: created.id, fileName, sizeBytes: content.length },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for attachment upload")
      );
      res.status(201).json({ attachment: toAttachmentMeta(created) });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/submissions/:id/attachments/:attachmentId — view/download the PDF
submissionsRouter.get("/:id/attachments/:attachmentId", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const attachmentId = parseIdParam(req, "attachmentId");
    const found = await findAttachmentWithContent(row.id, attachmentId);
    if (!found) throw new HttpError(404, "NOT_FOUND", "Attachment not found.");
    const download = req.query["download"] === "1";
    const safeName = found.file_name.replace(/["\\\r\n]/g, "_");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `${download ? "attachment" : "inline"}; filename="${safeName}"`
    );
    res.setHeader("Content-Length", String(found.content.length));
    res.send(found.content);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/submissions/:id/attachments/:attachmentId — move to the Recycle Bin
submissionsRouter.delete("/:id/attachments/:attachmentId", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const attachmentId = parseIdParam(req, "attachmentId");
    const found = await findAttachment(row.id, attachmentId);
    if (!found) throw new HttpError(404, "NOT_FOUND", "Attachment not found.");
    // School staff may only delete attachments they uploaded; SSA staff can delete any.
    if (!isSsa(req.auth!) && found.uploaded_by_user_id !== req.auth!.userId) {
      throw new HttpError(403, "FORBIDDEN", "You can only delete attachments you uploaded.");
    }
    await softDeleteAttachment(row.id, attachmentId, req.auth!.userId);
    const actorLabel = `${req.auth!.firstName} ${req.auth!.lastName}`.trim() || req.auth!.email;
    await recordActivityEvent({
      submissionId: row.id,
      eventType: "attachment_deleted",
      body: attachmentDeletedLabel(found.file_name, actorLabel)
    });
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "submission.attachment_deleted",
        entityType: "submission",
        entityId: row.id,
        before: { attachmentId, fileName: found.file_name, sizeBytes: found.size_bytes },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for attachment delete")
    );
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// POST /api/submissions/:id/attachments/:attachmentId/restore — restore from the Recycle Bin
submissionsRouter.post(
  "/:id/attachments/:attachmentId/restore",
  requireRole("ssa_admin", "ssa_staff"),
  async (req, res, next) => {
    try {
      const row = await loadSubmission(parseIdParam(req));
      assertScope(row, req);
      const attachmentId = parseIdParam(req, "attachmentId");
      await restoreAttachment(row.id, attachmentId);
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "submission.attachment_restored",
          entityType: "submission",
          entityId: row.id,
          after: { attachmentId },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for attachment restore")
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/submissions/:id/attachments/:attachmentId/permanent — purge from the Recycle Bin
submissionsRouter.delete(
  "/:id/attachments/:attachmentId/permanent",
  requireRole("ssa_admin", "ssa_staff"),
  async (req, res, next) => {
    try {
      const row = await loadSubmission(parseIdParam(req));
      assertScope(row, req);
      const attachmentId = parseIdParam(req, "attachmentId");
      await purgeAttachment(row.id, attachmentId);
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "submission.attachment_purged",
          entityType: "submission",
          entityId: row.id,
          before: { attachmentId },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for attachment purge")
      );
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// DELETE /api/submissions/:id — soft delete (move to the Recycle Bin)
// ---------------------------------------------------------------------------
submissionsRouter.delete("/:id", validateBody(deleteSubmissionSchema), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const { reason } = req.body as { reason?: string };
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);

    const actorLabel = `${auth.firstName} ${auth.lastName}`.trim();
    const cleanReason = reason?.trim() || null;

    try {
      await query(
        `UPDATE dbo.submissions
         SET deleted_at = SYSUTCDATETIME(), deleted_by_user_id = @actor, delete_reason = @reason, updated_at = SYSUTCDATETIME()
         WHERE id = @id AND deleted_at IS NULL`,
        { id: row.id, actor: auth.userId, reason: cleanReason }
      );
    } catch (err) {
      // The Recycle Bin columns come from a hand-applied migration. Without
      // them the record still bins on deleted_at alone.
      if (!isMissingColumnError(err)) throw err;
      await query(
        `UPDATE dbo.submissions SET deleted_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
         WHERE id = @id AND deleted_at IS NULL`,
        { id: row.id }
      );
    }

    await recordActivityEvent({
      submissionId: row.id,
      eventType: "record_deleted",
      body: recordDeletedLabel(actorLabel, cleanReason)
    });

    await audit(
      {
        actorUserId: auth.userId,
        actorLabel: auth.email,
        action: "submission.deleted",
        entityType: "submission",
        entityId: row.id,
        after: { publicId: row.public_id, reason: cleanReason },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for submission delete")
    );

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/submissions/:id/restore — bring a record back from the Recycle Bin
// ---------------------------------------------------------------------------
submissionsRouter.post("/:id/restore", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const row = await loadDeletedSubmission(parseIdParam(req));
    if (isTestRecord(row) && !canSeeTestRecords(auth)) {
      throw new HttpError(404, "NOT_FOUND", "Submission not found.");
    }
    const actorLabel = `${auth.firstName} ${auth.lastName}`.trim();

    try {
      await query(
        `UPDATE dbo.submissions
         SET deleted_at = NULL, deleted_by_user_id = NULL, delete_reason = NULL, updated_at = SYSUTCDATETIME()
         WHERE id = @id AND deleted_at IS NOT NULL`,
        { id: row.id }
      );
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      await query(
        `UPDATE dbo.submissions SET deleted_at = NULL, updated_at = SYSUTCDATETIME()
         WHERE id = @id AND deleted_at IS NOT NULL`,
        { id: row.id }
      );
    }

    await recordActivityEvent({
      submissionId: row.id,
      eventType: "record_restored",
      body: recordRestoredLabel(actorLabel)
    });

    await audit(
      {
        actorUserId: auth.userId,
        actorLabel: auth.email,
        action: "submission.restored",
        entityType: "submission",
        entityId: row.id,
        before: { deletedAt: row.deleted_at?.toISOString() ?? null, deletedByUserId: row.deleted_by_user_id, deleteReason: row.delete_reason },
        after: { publicId: row.public_id },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for submission restore")
    );

    const restored = await loadSubmission(row.id);
    res.json({ submission: toApi(restored) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// DELETE /api/submissions/:id/permanent — purge a record already in the bin
// ---------------------------------------------------------------------------
submissionsRouter.delete("/:id/permanent", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const row = await loadDeletedSubmission(parseIdParam(req));
    if (isTestRecord(row) && !canSeeTestRecords(auth)) {
      throw new HttpError(404, "NOT_FOUND", "Submission not found.");
    }

    // Child rows with a non-cascading FK must go before the submission itself.
    // notifications cascade; webhook_events and audit_log are append-only logs.
    await query(`DELETE FROM dbo.submission_comments WHERE submission_id = @id`, { id: row.id });
    await query(`DELETE FROM dbo.student_id_checks WHERE submission_id = @id`, { id: row.id });
    await query(`DELETE FROM dbo.submissions WHERE id = @id AND deleted_at IS NOT NULL`, { id: row.id });

    await audit(
      {
        actorUserId: auth.userId,
        actorLabel: auth.email,
        action: "submission.purged",
        entityType: "submission",
        entityId: row.id,
        before: {
          publicId: row.public_id,
          studentFirstName: row.student_first_name,
          studentLastName: row.student_last_name,
          schoolName: row.school_name ?? row.school_name_raw,
          deletedAt: row.deleted_at?.toISOString() ?? null,
          deletedByUserId: row.deleted_by_user_id,
          deleteReason: row.delete_reason
        },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for submission purge")
    );

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/submissions/:id
// ---------------------------------------------------------------------------
submissionsRouter.patch("/:id", async (req, res, next) => {
  try {
    const auth = req.auth!;
    const isSsa = auth.role === "ssa_admin" || auth.role === "ssa_staff";
    const schema = isSsa ? ssaStaffUpdateSchema : schoolStaffUpdateSchema;
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const details: Record<string, string> = {};
      for (const issue of parsed.error.issues) details[issue.path.join(".") || "(root)"] ??= issue.message;
      throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", details);
    }
    const body = parsed.data as Record<string, unknown>;

    const before = await loadSubmission(parseIdParam(req));
    assertScope(before, req);

    if (before.row_version.toString("base64") !== body["rowVersion"]) {
      throw new HttpError(409, "CONFLICT", "Someone else changed this record. Reload and try again.");
    }

    const sets: string[] = [];
    const params: Record<string, string | number | null | Buffer | Date> = { id: before.id };
    const map: Array<[string, string, string]> = [
      ["score", "score", "score"],
      ["scoreNote", "score_note", "scoreNote"],
      ["qualified", "qualified", "qualified"],
      ["parentPermission", "parent_permission", "parentPermission"],
      ["ssaFolder", "ssa_folder", "ssaFolder"],
      ["currentPlacement", "current_placement", "currentPlacement"],
      ["additionalInformation", "additional_information", "additionalInformation"],
      ["studentFirstName", "student_first_name", "studentFirstName"],
      ["studentLastName", "student_last_name", "studentLastName"],
      ["studentGradeLevel", "student_grade_level", "studentGradeLevel"],
      ["studentId", "student_id", "studentId"],
      ["parentName", "parent_name", "parentName"],
      ["email", "email", "email"],
      ["requestArea", "request_area", "requestArea"],
      ["homeroomTeacher", "homeroom_teacher", "homeroomTeacher"],
      ["calendarType", "calendar_type", "calendarType"],
      ["schoolId", "school_id", "schoolId"]
    ];
    for (const [apiKey, column, param] of map) {
      if (body[apiKey] === undefined) continue;
      sets.push(`${column} = @${param}`);
      params[param] = body[apiKey] as string | number | null;
    }
    if (body["calendarType"] !== undefined) {
      sets.push("calendar_group = @calendarGroup");
      params["calendarGroup"] = calendarGroup(String(body["calendarType"]));
    }
    if (body["qualified"] !== undefined) {
      sets.push("qualified_at = CASE WHEN @qualified IS NULL THEN NULL ELSE SYSUTCDATETIME() END");
      sets.push("qualified_by_user_id = CASE WHEN @qualified IS NULL THEN NULL ELSE @actor END");
      params["actor"] = auth.userId;
    }
    if (body["reviewed"] !== undefined) {
      sets.push("reviewed_at = CASE WHEN @reviewed = 1 THEN SYSUTCDATETIME() ELSE NULL END");
      sets.push("reviewed_by_user_id = CASE WHEN @reviewed = 1 THEN @actor ELSE NULL END");
      params["reviewed"] = body["reviewed"] ? 1 : 0;
      params["actor"] = auth.userId;
    }
    const window = body["receivedAt"] !== undefined ? await windowForYear(before.school_year) : null;
    const ranges = body["receivedAt"] !== undefined ? await windowRangesForYear(before.school_year) : [];
    const exceptions = body["receivedAt"] !== undefined ? await activeExceptionWindows(before.school_year) : [];
    const effects = deriveEditEffects(
      {
        studentId: before.student_id,
        requestArea: before.request_area,
        calendarType: before.calendar_type,
        receivedAt: before.received_at,
        isDuplicate: before.is_duplicate
      },
      body as { studentId?: string; requestArea?: string; calendarType?: string; receivedAt?: string },
      ranges,
      exceptions
    );
    const { studentIdChanged, receivedAtChanged, duplicateInputsChanged } = effects;

    if (studentIdChanged) {
      sets.push("student_id_verified = 'unverified'");
      sets.push("student_canvas_id = NULL");
      sets.push("student_id_checked_at = NULL");
      sets.push("student_id_check_error = NULL");
    }

    if (receivedAtChanged) {
      sets.push("received_at = @receivedAt");
      params["receivedAt"] = effects.nextReceivedAt;
      sets.push("window_status = @windowStatus");
      params["windowStatus"] = effects.windowStatus;
      sets.push("window_id = @windowId");
      params["windowId"] = window?.id ?? null;
      sets.push("window_range_id = @windowRangeId");
      params["windowRangeId"] = effects.windowRangeId;
      sets.push("exception_window_id = @exceptionWindowId");
      params["exceptionWindowId"] = effects.exceptionWindowId;
    }

    if (duplicateInputsChanged) {
      const nextStudentId = body["studentId"] !== undefined ? String(body["studentId"]) : before.student_id;
      const nextArea = body["requestArea"] !== undefined ? String(body["requestArea"]) : before.request_area;
      const duplicateOf = await findDuplicate(before.school_year, nextStudentId, nextArea, before.id);
      sets.push("is_duplicate = @isDuplicate");
      params["isDuplicate"] = duplicateOf !== null ? 1 : 0;
      sets.push("duplicate_of_id = @duplicateOfId");
      params["duplicateOfId"] = duplicateOf;
    }

    // A review acknowledgment belongs to the flag state it was made against.
    // When the reason the record is flagged changes (window, school match, or
    // duplicate flag), clear it so an old acknowledgment does not carry over.
    // An explicit `reviewed` in the same request wins.
    if (body["reviewed"] === undefined) {
      const nextWindowStatus = receivedAtChanged ? effects.windowStatus ?? before.window_status : before.window_status;
      const nextSchoolId = body["schoolId"] !== undefined ? (body["schoolId"] as number | null) : before.school_id;
      const nextIsDuplicate = duplicateInputsChanged ? params["isDuplicate"] === 1 : before.is_duplicate;
      if (
        flagReasonChanged(
          { windowStatus: before.window_status, schoolId: before.school_id, isDuplicate: before.is_duplicate },
          { windowStatus: nextWindowStatus, schoolId: nextSchoolId, isDuplicate: nextIsDuplicate }
        )
      ) {
        sets.push("reviewed_at = NULL");
        sets.push("reviewed_by_user_id = NULL");
      }
    }

    if (sets.length === 0) throw new HttpError(422, "VALIDATION_FAILED", "Nothing to update.");
    sets.push("updated_at = SYSUTCDATETIME()");

    try {
      await query(`UPDATE dbo.submissions SET ${sets.join(", ")} WHERE id = @id`, params);
    } catch (err) {
      // The reviewed columns come from a hand-applied migration. If it has
      // not run yet, say so plainly instead of a generic 500.
      if (isMissingColumnError(err)) {
        throw new HttpError(
          503,
          "MIGRATION_PENDING",
          "The reviewed migration (019_submission_reviewed.sql) has not been applied to this database yet."
        );
      }
      throw err;
    }
    const after = await loadSubmission(before.id);

    if (studentIdChanged) {
      validateInBackground(after.id, after.student_id);
    }
    if (body["qualified"] !== undefined && after.qualified !== before.qualified && after.school_id !== null) {
      await notifySchoolStaff(after.school_id, {
        type: "submission_reviewed",
        title: "Submission reviewed",
        body: `${after.public_id} was marked ${after.qualified === "yes" ? "qualified" : "not qualified"}.`,
        linkPath: `/submissions?submissionId=${after.id}`,
        submissionId: after.id
      });
    }

    const activityChanges: string[] = [];
    if (studentIdChanged) activityChanges.push(`Student ID ${before.student_id} → ${after.student_id} (re-verification started)`);
    if (receivedAtChanged) {
      activityChanges.push(
        `Date received ${before.received_at.toISOString()} → ${after.received_at.toISOString()} (window: ${after.window_status})`
      );
    }
    if (studentIdChanged || (body["requestArea"] !== undefined && String(body["requestArea"]) !== before.request_area)) {
      activityChanges.push(after.is_duplicate ? "Flagged as duplicate" : "Duplicate flag cleared");
    }
    if (activityChanges.length > 0) {
      await recordActivityEvent({
        submissionId: before.id,
        eventType: "record_edited",
        body: recordEditedLabel(activityChanges)
      });
    }

    await audit(
      {
        actorUserId: auth.userId,
        actorLabel: auth.email,
        action: "submission.updated",
        entityType: "submission",
        entityId: before.id,
        before: {
          score: before.score,
          scoreNote: before.score_note,
          qualified: before.qualified,
          parentPermission: before.parent_permission,
          ssaFolder: before.ssa_folder,
          currentPlacement: before.current_placement,
          additionalInformation: before.additional_information,
          studentId: before.student_id,
          parentName: before.parent_name,
          email: before.email,
          requestArea: before.request_area,
          calendarType: before.calendar_type,
          schoolId: before.school_id,
          receivedAt: before.received_at.toISOString(),
          windowStatus: before.window_status,
          isDuplicate: before.is_duplicate,
          reviewedAt: before.reviewed_at?.toISOString() ?? null,
          reviewedByUserId: before.reviewed_by_user_id
        },
        after: {
          ...body,
          reviewedAt: after.reviewed_at?.toISOString() ?? null,
          reviewedByUserId: after.reviewed_by_user_id
        },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for submission update")
    );

    // Dedicated audit entries so the Audit Trail shows who acknowledged a
    // flagged record (and who took the acknowledgment back).
    if (body["reviewed"] !== undefined && after.reviewed_at !== before.reviewed_at) {
      const reviewerLabel = `${auth.firstName} ${auth.lastName}`.trim() || auth.email;
      await recordActivityEvent({
        submissionId: before.id,
        eventType: body["reviewed"] ? "record_reviewed" : "record_unreviewed",
        body: body["reviewed"] ? recordReviewedLabel(reviewerLabel) : recordUnreviewedLabel(reviewerLabel)
      });
      await audit(
        {
          actorUserId: auth.userId,
          actorLabel: auth.email,
          action: body["reviewed"] ? "submission.reviewed" : "submission.unreviewed",
          entityType: "submission",
          entityId: before.id,
          before: { reviewedAt: before.reviewed_at?.toISOString() ?? null },
          after: { reviewedAt: after.reviewed_at?.toISOString() ?? null },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for submission review toggle")
      );
    }

    res.json({ submission: toApi(after) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/submissions/:id/checks — per-endpoint Student ID results
// ---------------------------------------------------------------------------
submissionsRouter.get("/:id/checks", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const checks = await query<{
      id: number;
      webhook_id: number | null;
      webhook_name: string;
      status: string;
      canvas_id: string | null;
      latency_ms: number | null;
      error: string | null;
      checked_at: Date;
    }>(
      `SELECT id, webhook_id, webhook_name, status, canvas_id, latency_ms, error, checked_at
       FROM dbo.student_id_checks WHERE submission_id = @id ORDER BY checked_at DESC, id DESC`,
      { id: row.id }
    );
    res.json({
      checks: checks.recordset.map((c) => ({
        id: c.id,
        webhookId: c.webhook_id,
        webhookName: c.webhook_name,
        status: c.status,
        canvasId: c.canvas_id,
        latencyMs: c.latency_ms,
        error: c.error,
        checkedAt: c.checked_at.toISOString()
      }))
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/submissions/:id/comments
// ---------------------------------------------------------------------------
submissionsRouter.post("/:id/comments", validateBody(commentSchema), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const { body } = req.body as { body: string };
    const author = auth.schoolId && auth.role === "school_staff"
      ? `${auth.firstName} ${auth.lastName}`
      : `${auth.firstName} ${auth.lastName} (SSA)`;
    const result = await query<{ id: number; created_at: Date }>(
      `SET NOCOUNT ON;
       DECLARE @out TABLE (id INT, created_at DATETIME2(3));
       INSERT INTO dbo.submission_comments (submission_id, user_id, author_label, body)
       OUTPUT INSERTED.id, INSERTED.created_at INTO @out (id, created_at)
       VALUES (@submissionId, @userId, @author, @body);
       SELECT id, created_at FROM @out;`,
      { submissionId: row.id, userId: auth.userId, author, body }
    );
    const created = result.recordset[0];
    res.status(201).json({
      comment: {
        id: created?.id,
        userId: auth.userId,
        author,
        body,
        createdAt: created?.created_at.toISOString() ?? new Date().toISOString()
      }
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/submissions/:id/verify-student-id — re-run validation now
// ---------------------------------------------------------------------------
submissionsRouter.post("/:id/verify-student-id", async (req, res, next) => {
  try {
    const row = await loadSubmission(parseIdParam(req));
    assertScope(row, req);
    const result = await validateStudentId(row.student_id);
    await query(
      `
      UPDATE dbo.submissions
      SET student_id_verified = @status, student_canvas_id = @canvasId,
          student_id_checked_at = SYSUTCDATETIME(), student_id_check_error = @error, updated_at = SYSUTCDATETIME()
      WHERE id = @id
      `,
      {
        id: row.id,
        status: result.status,
        canvasId: result.canvasId,
        error: result.error ? result.error.slice(0, 300) : null
      }
    );
    await recordChecks(row.id, result.results);
    await recordActivityEvent({
      submissionId: row.id,
      eventType: "student_id_checked",
      body: studentIdCheckLabel(
        result.status,
        result.results.map((r) => r.webhookName)
      )
    });
    await notifyStudentIdResult(row.id, result.status, result.error);
    res.json({
      status: result.status,
      canvasId: result.canvasId,
      latencyMs: result.latencyMs,
      error: result.error,
      results: result.results
    });
  } catch (err) {
    next(err);
  }
});
