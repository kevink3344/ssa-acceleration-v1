import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";

const poolQuery = vi.fn();

vi.mock("../db/pool.js", () => ({
  query: (...args: unknown[]) => poolQuery(...args),
  getPool: vi.fn()
}));
vi.mock("../auth/audit.js", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("../middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof AuthMiddleware>("../middleware/auth.js");
  return {
    ...actual,
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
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
vi.mock("../services/notifications.js", () => ({ notifySchoolStaff: vi.fn(), insertForUsers: vi.fn() }));
vi.mock("../services/activity.js", () => ({
  attachmentAddedLabel: vi.fn(),
  attachmentDeletedLabel: vi.fn(),
  recordActivityEvent: vi.fn(async () => undefined),
  recordDeletedLabel: vi.fn(),
  recordEditedLabel: vi.fn(),
  recordRestoredLabel: vi.fn(),
  recordReviewedLabel: vi.fn(),
  recordUnreviewedLabel: vi.fn(),
  studentIdCheckLabel: vi.fn()
}));
vi.mock("../services/duplicates.js", () => ({ findDuplicate: vi.fn(async () => null) }));
vi.mock("../services/intake.js", () => ({ createSubmission: vi.fn() }));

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
    window_status: "within",
    received_at: new Date("2027-01-10T12:00:00Z"),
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
    record_mode: "production",
    deleted_at: null,
    deleted_by_user_id: null,
    deleted_by_name: null,
    delete_reason: null,
    row_version: Buffer.from("v1"),
    created_at: new Date("2027-01-10T12:00:00Z"),
    updated_at: new Date("2027-01-10T12:00:00Z"),
    ...overrides
  };
}

const app = makeApp();

beforeEach(() => {
  poolQuery.mockReset();
});

describe("test records — list", () => {
  it("hides test records from SSA staff", async () => {
    let listSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSql = text;
      return { recordset: [submissionRow()] };
    });
    const res = await request(app).get("/api/submissions").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(listSql).toMatch(/record_mode IS NULL OR s\.record_mode = 'production'/);
  });

  it("hides test records from school staff", async () => {
    let listSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSql = text;
      return { recordset: [submissionRow()] };
    });
    const res = await request(app).get("/api/submissions").set("x-test-role", "school_staff");
    expect(res.status).toBe(200);
    expect(listSql).toMatch(/record_mode IS NULL OR s\.record_mode = 'production'/);
  });

  it("shows test records to SSA administrators", async () => {
    let listSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSql = text;
      return { recordset: [submissionRow({ record_mode: "test" })] };
    });
    const res = await request(app).get("/api/submissions").set("x-test-role", "ssa_admin");
    expect(res.status).toBe(200);
    expect(listSql).not.toMatch(/record_mode/);
    expect(res.body.submissions[0].recordMode).toBe("test");
  });

  it("lets an SSA administrator hide test records explicitly", async () => {
    let listSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSql = text;
      return { recordset: [submissionRow()] };
    });
    const res = await request(app)
      .get("/api/submissions?testRecords=exclude")
      .set("x-test-role", "ssa_admin");
    expect(res.status).toBe(200);
    expect(listSql).toMatch(/record_mode IS NULL OR s\.record_mode = 'production'/);
  });

  it("maps a NULL record_mode to production", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      return { recordset: [submissionRow({ record_mode: null })] };
    });
    const res = await request(app).get("/api/submissions").set("x-test-role", "ssa_admin");
    expect(res.body.submissions[0].recordMode).toBe("production");
  });
});

describe("test records — direct access", () => {
  it("returns 404 when staff open a test record by id", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow({ record_mode: "test" })] };
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/5").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(404);
  });

  it("lets an SSA administrator open a test record by id", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow({ record_mode: "test" })] };
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/5").set("x-test-role", "ssa_admin");
    expect(res.status).toBe(200);
    expect(res.body.submission.recordMode).toBe("test");
  });
});

describe("test records — summary", () => {
  it("filters test records out of the summary counts for staff", async () => {
    const sqls: string[] = [];
    poolQuery.mockImplementation(async (text: string) => {
      sqls.push(text);
      if (text.includes("AS flagged")) {
        return { recordset: [{ total: 1, qualified: 0, awaiting: 1, flagged: 0, reviewed: 0, duplicates: 0 }] };
      }
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(sqls.some((s) => /submissions\.record_mode IS NULL OR submissions\.record_mode = 'production'/.test(s))).toBe(true);
  });

  it("does not filter test records out of the summary for SSA administrators", async () => {
    const sqls: string[] = [];
    poolQuery.mockImplementation(async (text: string) => {
      sqls.push(text);
      if (text.includes("AS flagged")) {
        return { recordset: [{ total: 2, qualified: 0, awaiting: 2, flagged: 0, reviewed: 0, duplicates: 0 }] };
      }
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "ssa_admin");
    expect(res.status).toBe(200);
    expect(sqls.some((s) => /record_mode/.test(s))).toBe(false);
  });
});

describe("test records — exports and years", () => {
  it("excludes test records from the CSV export for staff", async () => {
    let sql = "";
    poolQuery.mockImplementation(async (text: string) => {
      sql = text;
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/export.csv").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(sql).toMatch(/record_mode IS NULL OR s\.record_mode = 'production'/);
  });

  it("excludes test records from the years list for staff", async () => {
    let sql = "";
    poolQuery.mockImplementation(async (text: string) => {
      sql = text;
      return { recordset: [{ school_year: "2026-2027" }] };
    });
    const res = await request(app).get("/api/submissions/years").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(sql).toMatch(/record_mode IS NULL OR submissions\.record_mode = 'production'/);
  });
});
