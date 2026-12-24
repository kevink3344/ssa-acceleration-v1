import { z } from "zod";

/** Field names the Apps Script and the manual-entry form send. */
export const FIELD_LABELS = [
  "email",
  "parent_name",
  "school_name",
  "calendar_type",
  "school_level",
  "student_first_name",
  "student_last_name",
  "student_id",
  "student_grade_level",
  "homeroom_teacher",
  "request_area"
] as const;

export type FieldLabel = (typeof FIELD_LABELS)[number];

export const webhookAnswerSchema = z.object({
  label: z.string().trim().min(1).max(120),
  item_id: z.string().trim().max(40).optional(),
  value: z.union([z.string(), z.array(z.string())])
});

export const webhookPayloadSchema = z.object({
  form_key: z.string().trim().min(1).max(60),
  answers: z.array(webhookAnswerSchema).min(1).max(100)
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

export interface SubmissionInput {
  email: string;
  parentName: string;
  schoolName: string;
  calendarType: string;
  schoolLevel: string | null;
  studentFirstName: string;
  studentLastName: string;
  studentId: string;
  studentGradeLevel: string | null;
  homeroomTeacher: string | null;
  requestArea: "Math" | "ELA";
}

/** Flattens the answers array into the fields the app stores. */
export function answersToInput(payload: WebhookPayload): Partial<SubmissionInput> & { unmapped: string[] } {
  const values: Record<string, string> = {};
  const unmapped: string[] = [];
  for (const answer of payload.answers) {
    const key = answer.label.trim().toLowerCase();
    const value = Array.isArray(answer.value) ? answer.value.join(", ") : answer.value;
    const text = String(value ?? "").trim();
    if (!text) continue;
    if ((FIELD_LABELS as readonly string[]).includes(key)) {
      // First answer wins: a branched question that was not shown is absent.
      if (!values[key]) values[key] = text;
    } else {
      unmapped.push(answer.label);
    }
  }

  const normalizedArea = (values["request_area"] ?? "").toLowerCase();
  const requestArea: "Math" | "ELA" | undefined = normalizedArea.includes("math")
    ? "Math"
    : normalizedArea.includes("english") || normalizedArea === "ela"
      ? "ELA"
      : undefined;

  return {
    email: values["email"],
    parentName: values["parent_name"],
    schoolName: values["school_name"],
    calendarType: values["calendar_type"],
    schoolLevel: (values["school_level"] ?? "").slice(0, 100) || null,
    studentFirstName: values["student_first_name"],
    studentLastName: values["student_last_name"],
    studentId: values["student_id"],
    studentGradeLevel: values["student_grade_level"] ?? null,
    homeroomTeacher: values["homeroom_teacher"] ?? null,
    requestArea,
    unmapped
  };
}

export const manualSubmissionSchema = z.object({
  schoolId: z.coerce.number().int().positive("Choose a school"),
  schoolYear: z.string().regex(/^\d{4}-\d{4}$/, "Use the format 2026-2027"),
  calendarType: z.string().trim().min(1).max(30),
  schoolLevel: z.string().trim().max(100).optional(),
  studentFirstName: z.string().trim().min(1).max(100),
  studentLastName: z.string().trim().min(1).max(100),
  studentGradeLevel: z.string().trim().max(10).optional(),
  studentId: z.string().trim().min(1).max(20),
  parentName: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(256),
  requestArea: z.enum(["Math", "ELA"]),
  homeroomTeacher: z.string().trim().max(200).optional(),
  /** SSA administrators only: mark this record as a test record (hidden from staff). */
  testRecord: z.boolean().optional()
});

export type ManualSubmission = z.infer<typeof manualSubmissionSchema>;

/** Fields school staff may change. SSA staff may change everything. */
const reviewFieldsShape = {
  score: z.coerce
    .number()
    .min(0, "Score must be between 0 and 100")
    .max(100, "Score must be between 0 and 100")
    .nullable()
    .optional(),
  scoreNote: z.string().trim().max(500).nullable().optional(),
  qualified: z.enum(["yes", "no"]).nullable().optional(),
  parentPermission: z.enum(["yes", "no"]).nullable().optional(),
  ssaFolder: z.enum(["yes", "no"]).nullable().optional(),
  currentPlacement: z.string().trim().max(300).nullable().optional(),
  additionalInformation: z.string().trim().max(4000).nullable().optional(),
  reviewed: z.boolean().optional(),
  rowVersion: z.string().min(1, "Reload the record and try again")
};

function hasReviewChange(v: Record<string, unknown>): boolean {
  return (
    v["score"] !== undefined ||
    v["scoreNote"] !== undefined ||
    v["qualified"] !== undefined ||
    v["parentPermission"] !== undefined ||
    v["ssaFolder"] !== undefined ||
    v["currentPlacement"] !== undefined ||
    v["additionalInformation"] !== undefined ||
    v["reviewed"] !== undefined
  );
}

export const schoolStaffUpdateSchema = z
  .object(reviewFieldsShape)
  .refine(hasReviewChange, "Nothing to update");

export const ssaStaffUpdateSchema = z
  .object({
    ...reviewFieldsShape,
    studentFirstName: z.string().trim().min(1).max(100).optional(),
    studentLastName: z.string().trim().min(1).max(100).optional(),
    studentGradeLevel: z.string().trim().max(10).nullable().optional(),
    studentId: z.string().trim().min(1).max(20).optional(),
    parentName: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().toLowerCase().email().max(256).optional(),
    requestArea: z.enum(["Math", "ELA"]).optional(),
    homeroomTeacher: z.string().trim().max(200).nullable().optional(),
    calendarType: z.string().trim().min(1).max(30).optional(),
    schoolId: z.coerce.number().int().positive().nullable().optional(),
    receivedAt: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time")
      .optional()
  })
  .refine(
    (v) => hasReviewChange(v) || Object.keys(v).filter((k) => k !== "rowVersion").length > 0,
    "Nothing to update"
  );

export const commentSchema = z.object({ body: z.string().trim().min(1, "Write a comment").max(2000) });

/** Optional reason recorded when a submission is moved to the Recycle Bin. */
export const deleteSubmissionSchema = z.object({
  reason: z.string().trim().max(300, "Keep the reason under 300 characters").optional()
});

export type DeleteSubmissionInput = z.infer<typeof deleteSubmissionSchema>;

export const shareSubmissionSchema = z.object({
  recipientIds: z
    .array(z.coerce.number().int().positive())
    .min(1, "Choose at least one recipient")
    .max(50, "Too many recipients")
    .transform((ids) => Array.from(new Set(ids))),
  note: z.string().trim().max(500, "Keep the note under 500 characters").optional()
});

export type ShareSubmissionInput = z.infer<typeof shareSubmissionSchema>;
