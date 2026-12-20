import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);
const recordActivityEventMock = vi.fn(async () => undefined);

const listAttachmentsMock = vi.fn();
const findAttachmentMock = vi.fn();
const findAttachmentWithContentMock = vi.fn();
const insertAttachmentMock = vi.fn();
const softDeleteAttachmentMock = vi.fn(async () => undefined);
const listDeletedAttachmentsMock = vi.fn();

vi.mock("../db/pool.js", () => ({
  query: (...args: unknown[]) => poolQuery(...args),
  getPool: vi.fn()
}));
vi.mock("../auth/audit.js", () => ({ audit: (...args: unknown[]) => auditMock(...(args as [])) }));
vi.mock("../middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof AuthMiddleware>("../middleware/auth.js");
  return {
    ...actual,
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      const role = (req.header("x-test-role") ?? "ssa_staff") as "ssa_admin" | "ssa_staff" | "school_staff";
      req.auth = {
        userId: role === "school_staff" ? 77 : 42,
        role,
        schoolId: role === "school_staff" ? 7 : null,
        email: "staff@example.com",
        firstName: "Test",
        lastName: "Staff",
        actingAs: null
      };
      next();
    }
  };
});
vi.mock("../services/notifications.js", () => ({ insertForUsers: vi.fn(), notifySchoolStaff: vi.fn(), notifySsStaff: vi.fn() }));
vi.mock("../services/student-id.js", () => ({
  notifyStudentIdResult: vi.fn(),
  recordChecks: vi.fn(),
  validateInBackground: vi.fn(),
  validateStudentId: vi.fn()
}));
vi.mock("../services/activity.js", () => ({
  attachmentAddedLabel: (name: string, who: string) => `Attachment added: ${name} by ${who}`,
  attachmentDeletedLabel: (name: string, who: string) => `Attachment moved to Recycle Bin: ${name} by ${who}`,
  recordActivityEvent: (...args: unknown[]) => recordActivityEventMock(...(args as [])),
  recordEditedLabel: () => "",
  recordDeletedLabel: () => "",
  recordRestoredLabel: () => "",
  recordReviewedLabel: () => "",
  recordUnreviewedLabel: () => "",
  studentIdCheckLabel: () => ""
}));
vi.mock("../db/attachments.js", () => ({
  findAttachment: (...args: unknown[]) => findAttachmentMock(...(args as [])),
  findAttachmentWithContent: (...args: unknown[]) => findAttachmentWithContentMock(...(args as [])),
  insertAttachment: (...args: unknown[]) => insertAttachmentMock(...(args as [])),
  listAttachments: (...args: unknown[]) => listAttachmentsMock(...(args as [])),
  listDeletedAttachments: (...args: unknown[]) => listDeletedAttachmentsMock(...(args as [])),
  purgeAttachment: vi.fn(),
  restoreAttachment: vi.fn(),
  softDeleteAttachment: (...args: unknown[]) => softDeleteAttachmentMock(...(args as [])),
  toAttachmentMeta: (r: Record<string, unknown>) => ({
    id: r.id,
    submissionId: r.submission_id,
    fileName: r.file_name,
    sizeBytes: r.size_bytes,
    uploadedBy: r.uploaded_by_label,
    createdAt: "2026-12-19T00:00:00.000Z"
  })
}));

import { submissionsRouter } from "./submissions.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/submissions", submissionsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const submissionRow = {
  id: 5,
  public_id: "SSA-2027-000005",
  school_id: 7,
  school_name: "Apex Elementary",
  school_name_raw: "Apex Elementary",
  school_match_method: "manual",
  school_match_confidence: 1,
  school_year: "2026-2027",
  calendar_type: "Traditional",
  calendar_group: "standard",
  school_level: null,
  student_first_name: "A",
  student_last_name: "B",
  student_grade_level: null,
  student_id: "123",
  student_canvas_id: null,
  student_id_verified: "unverified",
  student_id_checked_at: null,
  student_id_check_error: null,
  parent_name: "P",
  email: "p@example.com",
  request_area: "Math",
  homeroom_teacher: null,
  is_duplicate: false,
  duplicate_of_id: null,
  window_status: "within",
  exception_window_id: null,
  exception_window_name: null,
  window_range_id: null,
  window_range_name: null,
  received_at: new Date("2027-01-10T12:00:00Z"),
  source: "manual",
  score: null,
  score_note: null,
  qualified: null,
  qualified_at: null,
  parent_permission: null,
  ssa_folder: null,
  current_placement: null,
  additional_information: null,
  reviewed_at: null,
  reviewed_by_user_id: null,
  reviewed_by_name: null,
  deleted_at: null,
  deleted_by_user_id: null,
  deleted_by_name: null,
  delete_reason: null,
  row_version: Buffer.from("v1"),
  created_at: new Date("2027-01-10T12:00:00Z"),
  updated_at: new Date("2027-01-10T12:00:00Z")
};

const PDF = Buffer.from("%PDF-1.4\n%test\n", "ascii");

beforeEach(() => {
  poolQuery.mockReset();
  auditMock.mockClear();
  recordActivityEventMock.mockClear();
  listAttachmentsMock.mockReset().mockResolvedValue([]);
  findAttachmentMock.mockReset();
  findAttachmentWithContentMock.mockReset();
  insertAttachmentMock.mockReset();
  softDeleteAttachmentMock.mockClear();
  listDeletedAttachmentsMock.mockReset();
  // loadSubmission -> selectSubmissions query returns the row
  poolQuery.mockImplementation(async (sql: string) => {
    if (/FROM dbo\.submissions/i.test(sql) && /WHERE s\.id = @id/i.test(sql)) return { recordset: [submissionRow] };
    return { recordset: [] };
  });
});

describe("submission attachments", () => {
  it("lists attachments (metadata only)", async () => {
    listAttachmentsMock.mockResolvedValue([{ id: 1, submission_id: 5, file_name: "a.pdf", size_bytes: 10, uploaded_by_label: "Test Staff" }]);
    const res = await request(makeApp()).get("/api/submissions/5/attachments");
    expect(res.status).toBe(200);
    expect(res.body.attachments[0]).toMatchObject({ id: 1, fileName: "a.pdf" });
  });

  it("uploads a PDF", async () => {
    insertAttachmentMock.mockResolvedValue({ id: 3, submission_id: 5, file_name: "report.pdf", size_bytes: PDF.length, uploaded_by_label: "Test Staff", created_at: new Date() });
    const res = await request(makeApp())
      .post("/api/submissions/5/attachments?name=report.pdf")
      .set("Content-Type", "application/pdf")
      .send(PDF);
    expect(res.status).toBe(201);
    expect(res.body.attachment).toMatchObject({ id: 3, fileName: "report.pdf" });
    expect(recordActivityEventMock).toHaveBeenCalled();
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: "submission.attachment_added" }), expect.any(Function));
  });

  it("rejects a non-PDF body", async () => {
    const res = await request(makeApp())
      .post("/api/submissions/5/attachments?name=x.pdf")
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("not a pdf"));
    expect(res.status).toBe(422);
    expect(insertAttachmentMock).not.toHaveBeenCalled();
  });

  it("scopes school staff to their own school", async () => {
    const otherSchool = { ...submissionRow, school_id: 99 };
    poolQuery.mockImplementation(async (sql: string) => {
      if (/FROM dbo\.submissions/i.test(sql) && /WHERE s\.id = @id/i.test(sql)) return { recordset: [otherSchool] };
      return { recordset: [] };
    });
    const res = await request(makeApp())
      .get("/api/submissions/5/attachments")
      .set("x-test-role", "school_staff");
    expect(res.status).toBe(403);
  });

  it("school staff cannot delete an attachment uploaded by someone else", async () => {
    findAttachmentMock.mockResolvedValue({ id: 4, submission_id: 5, file_name: "a.pdf", uploaded_by_user_id: 42, uploaded_by_label: "Other" });
    const res = await request(makeApp())
      .delete("/api/submissions/5/attachments/4")
      .set("x-test-role", "school_staff");
    expect(res.status).toBe(403);
    expect(softDeleteAttachmentMock).not.toHaveBeenCalled();
  });

  it("school staff can delete their own attachment", async () => {
    findAttachmentMock.mockResolvedValue({ id: 4, submission_id: 5, file_name: "a.pdf", uploaded_by_user_id: 77, uploaded_by_label: "Test Staff" });
    const res = await request(makeApp())
      .delete("/api/submissions/5/attachments/4")
      .set("x-test-role", "school_staff");
    expect(res.status).toBe(204);
    expect(softDeleteAttachmentMock).toHaveBeenCalledWith(5, 4, 77);
  });

  it("serves the PDF inline", async () => {
    findAttachmentWithContentMock.mockResolvedValue({ id: 4, file_name: "a.pdf", content: PDF });
    const res = await request(makeApp()).get("/api/submissions/5/attachments/4");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain("inline");
  });
});
