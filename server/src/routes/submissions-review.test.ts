import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";
import type * as WindowsService from "../services/windows.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);

vi.mock("../db/pool.js", () => ({
  query: (...args: unknown[]) => poolQuery(...args),
  getPool: vi.fn()
}));
vi.mock("../auth/audit.js", () => ({
  audit: (...args: unknown[]) => auditMock(...(args as []))
}));
vi.mock("../middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof AuthMiddleware>("../middleware/auth.js");
  return {
    ...actual,
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      // Tests set the caller via an x-test-role header.
      const role = (req.header("x-test-role") ?? "ssa_staff") as "ssa_admin" | "ssa_staff" | "school_staff";
      req.auth = {
        userId: 42,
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
vi.mock("../services/student-id.js", () => ({
  notifyStudentIdResult: vi.fn(),
  recordChecks: vi.fn(),
  validateInBackground: vi.fn(),
  validateStudentId: vi.fn()
}));
vi.mock("../services/notifications.js", () => ({ notifySchoolStaff: vi.fn() }));
vi.mock("../services/activity.js", () => ({
  recordActivityEvent: vi.fn(),
  recordEditedLabel: (changes: string[]) => changes.join("; "),
  recordReviewedLabel: (actor: string) => `Marked as reviewed by ${actor}`,
  recordUnreviewedLabel: (actor: string) => `Marked as not reviewed by ${actor}`,
  studentIdCheckLabel: () => ""
}));
vi.mock("../services/windows.js", async () => {
  const actual = await vi.importActual<typeof WindowsService>("../services/windows.js");
  return { ...actual, windowForYear: vi.fn(async () => null) };
});
vi.mock("../services/duplicates.js", () => ({ findDuplicate: vi.fn(async () => null) }));

import { submissionsRouter } from "./submissions.js";
import { recordActivityEvent } from "../services/activity.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/submissions", submissionsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

function submissionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    public_id: "SSA-000005",
    school_id: 7,
    school_name: "Apex Elementary",
    school_name_raw: "Apex Elementary",
    school_match_method: "exact",
    school_match_confidence: 1,
    school_year: "2026-2027",
    calendar_type: "Traditional",
    calendar_group: "standard",
    school_level: "Elementary",
    student_first_name: "Ada",
    student_last_name: "Lovelace",
    student_grade_level: "4",
    student_id: "1049283",
    student_canvas_id: null,
    student_id_verified: "verified",
    student_id_checked_at: null,
    student_id_check_error: null,
    parent_name: "Parent Lovelace",
    email: "parent@example.com",
    request_area: "Math",
    homeroom_teacher: null,
    is_duplicate: false,
    duplicate_of_id: null,
    window_status: "outside",
    received_at: new Date("2027-02-01T12:00:00Z"),
    source: "google_form",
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
    row_version: Buffer.from("v1"),
    created_at: new Date("2027-02-01T12:00:00Z"),
    updated_at: new Date("2027-02-01T12:00:00Z"),
    ...overrides
  };
}

const app = makeApp();

beforeEach(() => {
  poolQuery.mockReset();
  auditMock.mockClear();
});

describe("PATCH /api/submissions/:id reviewed toggle", () => {
  it("marks a flagged record reviewed and records who/when", async () => {
    const before = submissionRow();
    const after = submissionRow({ reviewed_at: new Date("2026-12-17T12:00:00Z"), reviewed_by_user_id: 42, reviewed_by_name: "Test Staff" });
    let updateText = "";
    let updateParams: Record<string, unknown> = {};
    poolQuery.mockImplementation(async (text: string, params: Record<string, unknown> = {}) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        updateText = text;
        updateParams = params;
        return { recordset: [] };
      }
      // loadSubmission: first call (before) then after.
      if (text.includes("WHERE s.id = @id")) {
        return { recordset: [poolQuery.mock.calls.filter((c) => String(c[0]).includes("WHERE s.id = @id")).length === 1 ? before : after] };
      }
      return { recordset: [] };
    });

    const res = await request(app)
      .patch("/api/submissions/5")
      .set("x-test-role", "school_staff")
      .send({ rowVersion: Buffer.from("v1").toString("base64"), reviewed: true });

    expect(res.status).toBe(200);
    expect(res.body.submission.reviewedAt).toBe("2026-12-17T12:00:00.000Z");
    expect(res.body.submission.reviewedByUserId).toBe(42);
    expect(updateText).toMatch(/reviewed_at = CASE WHEN @reviewed = 1 THEN SYSUTCDATETIME\(\) ELSE NULL END/);
    expect(updateParams["reviewed"]).toBe(1);
    expect(updateParams["actor"]).toBe(42);
    // Dedicated audit entry for the acknowledgment.
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "submission.reviewed", entityId: 5 }),
      expect.any(Function)
    );
    // Activity history entry with the reviewer's name.
    expect(recordActivityEvent).toHaveBeenCalledWith({
      submissionId: 5,
      eventType: "record_reviewed",
      body: "Marked as reviewed by Test Staff"
    });
  });

  it("clears the reviewed state when reviewed is false", async () => {
    const before = submissionRow({ reviewed_at: new Date("2026-12-17T12:00:00Z"), reviewed_by_user_id: 42 });
    const after = submissionRow();
    let updateParams: Record<string, unknown> = {};
    poolQuery.mockImplementation(async (text: string, params: Record<string, unknown> = {}) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        updateParams = params;
        return { recordset: [] };
      }
      if (text.includes("WHERE s.id = @id")) {
        return { recordset: [poolQuery.mock.calls.filter((c) => String(c[0]).includes("WHERE s.id = @id")).length === 1 ? before : after] };
      }
      return { recordset: [] };
    });

    const res = await request(app)
      .patch("/api/submissions/5")
      .set("x-test-role", "ssa_staff")
      .send({ rowVersion: Buffer.from("v1").toString("base64"), reviewed: false });

    expect(res.status).toBe(200);
    expect(res.body.submission.reviewedAt).toBeNull();
    expect(updateParams["reviewed"]).toBe(0);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "submission.unreviewed", entityId: 5 }),
      expect.any(Function)
    );
    expect(recordActivityEvent).toHaveBeenCalledWith({
      submissionId: 5,
      eventType: "record_unreviewed",
      body: "Marked as not reviewed by Test Staff"
    });
  });

  it("clears the acknowledgment when the flag reason changes (school match fixed)", async () => {
    const before = submissionRow({ school_id: null, school_name: null, window_status: "within" });
    const after = submissionRow({ school_id: 7, school_name: "Apex Elementary", window_status: "within" });
    let updateText = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        updateText = text;
        return { recordset: [] };
      }
      if (text.includes("WHERE s.id = @id")) {
        return { recordset: [poolQuery.mock.calls.filter((c) => String(c[0]).includes("WHERE s.id = @id")).length === 1 ? before : after] };
      }
      return { recordset: [] };
    });

    const res = await request(app)
      .patch("/api/submissions/5")
      .set("x-test-role", "ssa_staff")
      .send({ rowVersion: Buffer.from("v1").toString("base64"), schoolId: 7 });

    expect(res.status).toBe(200);
    expect(updateText).toMatch(/reviewed_at = NULL/);
    expect(updateText).toMatch(/reviewed_by_user_id = NULL/);
  });

  it("rejects a stale rowVersion with 409", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [submissionRow()] }));
    const res = await request(app)
      .patch("/api/submissions/5")
      .set("x-test-role", "ssa_staff")
      .send({ rowVersion: Buffer.from("stale").toString("base64"), reviewed: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("blocks school staff from another school's record", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [submissionRow({ school_id: 8 })] }));
    const res = await request(app)
      .patch("/api/submissions/5")
      .set("x-test-role", "school_staff")
      .send({ rowVersion: Buffer.from("v1").toString("base64"), reviewed: true });
    expect(res.status).toBe(403);
  });
});

describe("GET /api/submissions/summary reviewed exclusion", () => {
  it("excludes reviewed rows from the flagged count and reports the reviewed subset", async () => {
    let summarySql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("AS flagged")) {
        summarySql = text;
        return { recordset: [{ total: 10, qualified: 4, awaiting: 3, flagged: 2, reviewed: 1, duplicates: 0 }] };
      }
      return { recordset: [] };
    });

    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ flagged: 2, reviewed: 1 });
    expect(summarySql).toMatch(/reviewed_at IS NULL/);
    expect(summarySql).toMatch(/reviewed_at IS NOT NULL/);
  });

  it("degrades to treating every row as not reviewed when the column is missing", async () => {
    let calls = 0;
    poolQuery.mockImplementation(async (text: string) => {
      if (!text.includes("AS flagged")) return { recordset: [] };
      calls += 1;
      if (calls === 1) {
        const err = new Error("Invalid column name 'reviewed_at'.") as Error & { number?: number };
        err.number = 207;
        throw err;
      }
      return { recordset: [{ total: 10, qualified: 4, awaiting: 3, flagged: 3, reviewed: 0, duplicates: 0 }] };
    });

    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ flagged: 3, reviewed: 0 });
    expect(calls).toBe(2);
  });
});
