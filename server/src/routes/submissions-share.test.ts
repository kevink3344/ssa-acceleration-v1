import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";
import type * as NotificationsService from "../services/notifications.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);
const insertForUsersMock = vi.fn(async () => undefined);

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
vi.mock("../services/notifications.js", async () => {
  const actual = await vi.importActual<typeof NotificationsService>("../services/notifications.js");
  return { ...actual, insertForUsers: (...args: unknown[]) => insertForUsersMock(...(args as [])) };
});
vi.mock("../services/student-id.js", () => ({
  notifyStudentIdResult: vi.fn(),
  recordChecks: vi.fn(),
  validateInBackground: vi.fn(),
  validateStudentId: vi.fn()
}));
vi.mock("../services/activity.js", () => ({
  recordActivityEvent: vi.fn(),
  recordEditedLabel: (changes: string[]) => changes.join("; "),
  studentIdCheckLabel: () => ""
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
    row_version: Buffer.from("v1"),
    created_at: new Date("2027-01-10T12:00:00Z"),
    updated_at: new Date("2027-01-10T12:00:00Z"),
    ...overrides
  };
}

const app = makeApp();

beforeEach(() => {
  poolQuery.mockReset();
  auditMock.mockClear();
  insertForUsersMock.mockClear();
});

describe("GET /api/submissions/share-recipients", () => {
  it("scopes school staff to their own school plus SSA staff/admins", async () => {
    let sql = "";
    poolQuery.mockImplementation(async (text: string) => {
      sql = text;
      return {
        recordset: [
          { id: 10, email: "a@x.com", first_name: "A", last_name: "One", role: "school_staff", school_id: 7, school_name: "Apex" },
          { id: 11, email: "b@x.com", first_name: "B", last_name: "Two", role: "ssa_admin", school_id: null, school_name: null }
        ]
      };
    });
    const res = await request(app).get("/api/submissions/share-recipients").set("x-test-role", "school_staff");
    expect(res.status).toBe(200);
    expect(sql).toMatch(/u\.school_id = @scopeSchool OR u\.role IN \('ssa_admin', 'ssa_staff'\)/);
    expect(res.body.users.map((u: { id: number }) => u.id)).toEqual([10, 11]);
  });

  it("lets SSA staff list everyone active (excluding themselves)", async () => {
    let sql = "";
    poolQuery.mockImplementation(async (text: string) => {
      sql = text;
      return {
        recordset: [
          { id: 20, email: "c@x.com", first_name: "C", last_name: "Three", role: "school_staff", school_id: 9, school_name: "Other" }
        ]
      };
    });
    const res = await request(app).get("/api/submissions/share-recipients").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(sql).toMatch(/u\.status = 'active'/);
    expect(sql).not.toMatch(/scopeSchool/);
    expect(res.body.users.map((u: { id: number }) => u.id)).toEqual([20]);
  });
});

describe("POST /api/submissions/:id/share", () => {
  it("sends one notification per recipient and audits the share", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow()] };
      if (text.includes("FROM dbo.users WHERE id IN")) {
        return {
          recordset: [
            { id: 10, role: "school_staff", school_id: 7, status: "active" },
            { id: 11, role: "ssa_admin", school_id: null, status: "active" }
          ]
        };
      }
      return { recordset: [] };
    });

    const res = await request(app)
      .post("/api/submissions/5/share")
      .set("x-test-role", "school_staff")
      .send({ recipientIds: [10, 11], note: "Please review" });

    expect(res.status).toBe(201);
    expect(res.body.shared).toBe(2);
    expect(insertForUsersMock).toHaveBeenCalledWith(
      [10, 11],
      expect.objectContaining({
        type: "submission_shared",
        linkPath: "/submissions?submissionId=5",
        submissionId: 5,
        createdByUserId: 42,
        body: "Shared by Test Staff · Please review"
      })
    );
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "submission.shared", entityId: 5 }),
      expect.any(Function)
    );
  });

  it("rejects a recipient outside the caller's sharing scope with 403", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow()] };
      if (text.includes("FROM dbo.users WHERE id IN")) {
        // Another school's staff member — not allowed for school staff.
        return { recordset: [{ id: 99, role: "school_staff", school_id: 8, status: "active" }] };
      }
      return { recordset: [] };
    });

    const res = await request(app)
      .post("/api/submissions/5/share")
      .set("x-test-role", "school_staff")
      .send({ recipientIds: [99] });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("OUT_OF_SCOPE");
    expect(insertForUsersMock).not.toHaveBeenCalled();
  });

  it("rejects sharing with yourself", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow()] };
      if (text.includes("FROM dbo.users WHERE id IN")) {
        return { recordset: [{ id: 42, role: "ssa_staff", school_id: null, status: "active" }] };
      }
      return { recordset: [] };
    });
    const res = await request(app)
      .post("/api/submissions/5/share")
      .set("x-test-role", "ssa_staff")
      .send({ recipientIds: [42] });
    expect(res.status).toBe(403);
  });

  it("rejects an empty recipient list with 422", async () => {
    const res = await request(app)
      .post("/api/submissions/5/share")
      .set("x-test-role", "ssa_staff")
      .send({ recipientIds: [] });
    expect(res.status).toBe(422);
  });

  it("blocks school staff from sharing a record outside their school", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow({ school_id: 8 })] };
      return { recordset: [] };
    });
    const res = await request(app)
      .post("/api/submissions/5/share")
      .set("x-test-role", "school_staff")
      .send({ recipientIds: [10] });
    expect(res.status).toBe(403);
  });
});
