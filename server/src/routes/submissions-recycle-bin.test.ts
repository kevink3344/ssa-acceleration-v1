import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";
import type * as ActivityService from "../services/activity.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);
const recordActivityEventMock = vi.fn(async () => undefined);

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
vi.mock("../services/student-id.js", () => ({
  notifyStudentIdResult: vi.fn(),
  recordChecks: vi.fn(),
  validateInBackground: vi.fn(),
  validateStudentId: vi.fn()
}));
vi.mock("../services/notifications.js", () => ({ notifySchoolStaff: vi.fn(), insertForUsers: vi.fn() }));
vi.mock("../services/activity.js", async () => {
  const actual = await vi.importActual<typeof ActivityService>("../services/activity.js");
  return { ...actual, recordActivityEvent: (...args: unknown[]) => recordActivityEventMock(...(args as [])) };
});
vi.mock("../services/duplicates.js", () => ({ findDuplicate: vi.fn(async () => null) }));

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
  auditMock.mockClear();
  recordActivityEventMock.mockClear();
});

describe("DELETE /api/submissions/:id (soft delete)", () => {
  it("sets deleted_at and records who/why, audits, and logs activity", async () => {
    let updateSql = "";
    let updateParams: Record<string, unknown> = {};
    poolQuery.mockImplementation(async (text: string, params: Record<string, unknown> = {}) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        updateSql = text;
        updateParams = params;
        return { recordset: [] };
      }
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow()] };
      return { recordset: [] };
    });

    const res = await request(app)
      .delete("/api/submissions/5")
      .set("x-test-role", "school_staff")
      .send({ reason: "Duplicate" });

    expect(res.status).toBe(204);
    expect(updateSql).toMatch(/deleted_at = SYSUTCDATETIME\(\)/);
    expect(updateSql).toMatch(/deleted_by_user_id = @actor/);
    expect(updateSql).toMatch(/delete_reason = @reason/);
    expect(updateParams["actor"]).toBe(42);
    expect(updateParams["reason"]).toBe("Duplicate");
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "submission.deleted", entityId: 5, after: { publicId: "SSA-000005", reason: "Duplicate" } }),
      expect.any(Function)
    );
    expect(recordActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ submissionId: 5, eventType: "record_deleted", body: expect.stringContaining("Moved to Recycle Bin") })
    );
  });

  it("degrades to deleted_at alone when the Recycle Bin columns are missing", async () => {
    let fallbackSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        if (/deleted_by_user_id/.test(text)) {
          const err = new Error("Invalid column name 'deleted_by_user_id'.") as Error & { number?: number };
          err.number = 207;
          throw err;
        }
        fallbackSql = text;
        return { recordset: [] };
      }
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow()] };
      return { recordset: [] };
    });

    const res = await request(app).delete("/api/submissions/5").set("x-test-role", "ssa_staff").send({});
    expect(res.status).toBe(204);
    expect(fallbackSql).toMatch(/deleted_at = SYSUTCDATETIME\(\)/);
    expect(fallbackSql).not.toMatch(/deleted_by_user_id/);
  });

  it("blocks school staff from deleting another school's record", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("WHERE s.id = @id")) return { recordset: [submissionRow({ school_id: 8 })] };
      return { recordset: [] };
    });
    const res = await request(app).delete("/api/submissions/5").set("x-test-role", "school_staff").send({});
    expect(res.status).toBe(403);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("rejects a reason over 300 characters with 422", async () => {
    const res = await request(app)
      .delete("/api/submissions/5")
      .set("x-test-role", "ssa_staff")
      .send({ reason: "x".repeat(301) });
    expect(res.status).toBe(422);
  });

  it("returns 404 IN_RECYCLE_BIN for an already-deleted record", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("deleted_at IS NOT NULL")) return { recordset: [{ id: 5 }] };
      return { recordset: [] };
    });
    const res = await request(app).delete("/api/submissions/5").set("x-test-role", "ssa_staff").send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("IN_RECYCLE_BIN");
  });

  it("returns 404 NOT_FOUND for a record that does not exist", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [] }));
    const res = await request(app).delete("/api/submissions/5").set("x-test-role", "ssa_staff").send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("GET /api/submissions/recycle-bin", () => {
  it("lists deleted records for SSA staff, newest deletion first", async () => {
    let listSql = "";
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSql = text;
      return {
        recordset: [
          submissionRow({
            deleted_at: new Date("2026-12-17T12:00:00Z"),
            deleted_by_user_id: 42,
            deleted_by_name: "Test Staff",
            delete_reason: "Duplicate"
          })
        ]
      };
    });

    const res = await request(app).get("/api/submissions/recycle-bin").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.submissions[0]).toMatchObject({
      id: 5,
      deletedAt: "2026-12-17T12:00:00.000Z",
      deletedByUserId: 42,
      deletedByName: "Test Staff",
      deleteReason: "Duplicate"
    });
    expect(listSql).toMatch(/s\.deleted_at IS NOT NULL/);
    expect(listSql).toMatch(/ORDER BY s\.deleted_at DESC/);
  });

  it("blocks school staff with 403", async () => {
    const res = await request(app).get("/api/submissions/recycle-bin").set("x-test-role", "school_staff");
    expect(res.status).toBe(403);
    expect(poolQuery).not.toHaveBeenCalled();
  });
});

describe("POST /api/submissions/:id/restore", () => {
  it("clears the Recycle Bin columns, audits, and returns the restored submission", async () => {
    let updateSql = "";
    let loadCalls = 0;
    poolQuery.mockImplementation(async (text: string) => {
      if (text.startsWith("UPDATE dbo.submissions")) {
        updateSql = text;
        return { recordset: [] };
      }
      if (text.includes("deleted_at IS NOT NULL")) {
        return {
          recordset: [
            submissionRow({
              deleted_at: new Date("2026-12-17T12:00:00Z"),
              deleted_by_user_id: 42,
              delete_reason: "Duplicate"
            })
          ]
        };
      }
      if (text.includes("WHERE s.id = @id")) {
        loadCalls += 1;
        return { recordset: [submissionRow()] };
      }
      return { recordset: [] };
    });

    const res = await request(app).post("/api/submissions/5/restore").set("x-test-role", "ssa_staff").send({});
    expect(res.status).toBe(200);
    expect(res.body.submission.id).toBe(5);
    expect(res.body.submission.deletedAt).toBeNull();
    expect(loadCalls).toBe(1);
    expect(updateSql).toMatch(/deleted_at = NULL/);
    expect(updateSql).toMatch(/deleted_by_user_id = NULL/);
    expect(updateSql).toMatch(/delete_reason = NULL/);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "submission.restored", entityId: 5 }),
      expect.any(Function)
    );
    expect(recordActivityEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ submissionId: 5, eventType: "record_restored" })
    );
  });

  it("blocks school staff with 403", async () => {
    const res = await request(app).post("/api/submissions/5/restore").set("x-test-role", "school_staff").send({});
    expect(res.status).toBe(403);
  });

  it("returns 404 when the record is not in the Recycle Bin", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [] }));
    const res = await request(app).post("/api/submissions/5/restore").set("x-test-role", "ssa_staff").send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("DELETE /api/submissions/:id/permanent", () => {
  it("removes child rows then the submission, and audits what was purged", async () => {
    const deletes: string[] = [];
    poolQuery.mockImplementation(async (text: string) => {
      if (text.startsWith("DELETE FROM")) {
        deletes.push(text);
        return { recordset: [] };
      }
      if (text.includes("deleted_at IS NOT NULL")) {
        return {
          recordset: [
            submissionRow({
              deleted_at: new Date("2026-12-17T12:00:00Z"),
              deleted_by_user_id: 42,
              delete_reason: "Duplicate"
            })
          ]
        };
      }
      return { recordset: [] };
    });

    const res = await request(app).delete("/api/submissions/5/permanent").set("x-test-role", "ssa_admin").send();
    expect(res.status).toBe(204);
    expect(deletes[0]).toMatch(/DELETE FROM dbo\.submission_comments WHERE submission_id = @id/);
    expect(deletes[1]).toMatch(/DELETE FROM dbo\.student_id_checks WHERE submission_id = @id/);
    expect(deletes[2]).toMatch(/DELETE FROM dbo\.submissions WHERE id = @id AND deleted_at IS NOT NULL/);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "submission.purged",
        entityId: 5,
        before: expect.objectContaining({
          publicId: "SSA-000005",
          studentFirstName: "Ada",
          studentLastName: "Lovelace",
          schoolName: "Apex Elementary",
          deleteReason: "Duplicate"
        })
      }),
      expect.any(Function)
    );
  });

  it("refuses a live record (must be soft-deleted first)", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [] }));
    const res = await request(app).delete("/api/submissions/5/permanent").set("x-test-role", "ssa_staff").send();
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/Recycle Bin/);
  });

  it("blocks school staff with 403", async () => {
    const res = await request(app).delete("/api/submissions/5/permanent").set("x-test-role", "school_staff").send();
    expect(res.status).toBe(403);
  });
});

describe("GET /api/submissions when the Recycle Bin migration has not run", () => {
  it("falls back to the column list without deleted_by_user_id / delete_reason", async () => {
    const listSqls: string[] = [];
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("COUNT(*)")) return { recordset: [{ n: 1 }] };
      listSqls.push(text);
      if (/deleted_by_user_id|delete_reason/.test(text)) {
        const err = new Error("Invalid column name 'deleted_by_user_id'.") as Error & { number?: number };
        err.number = 207;
        throw err;
      }
      return { recordset: [submissionRow()] };
    });

    const res = await request(app).get("/api/submissions").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.submissions[0].id).toBe(5);
    // The first attempt referenced the missing columns; the successful
    // fallback does not.
    expect(listSqls[0]).toMatch(/deleted_by_user_id/);
    const fallback = listSqls[listSqls.length - 1]!;
    expect(fallback).not.toMatch(/deleted_by_user_id/);
    expect(fallback).not.toMatch(/delete_reason/);
  });
});

describe("GET /api/submissions/summary deleted count", () => {
  it("reports the Recycle Bin count for SSA staff", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("AS flagged")) {
        return { recordset: [{ total: 10, qualified: 4, awaiting: 3, flagged: 2, reviewed: 1, duplicates: 0 }] };
      }
      if (text.includes("deleted_at IS NOT NULL")) return { recordset: [{ n: 3 }] };
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "ssa_staff");
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(3);
  });

  it("omits the Recycle Bin count for school staff", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("AS flagged")) {
        return { recordset: [{ total: 10, qualified: 4, awaiting: 3, flagged: 2, reviewed: 1, duplicates: 0 }] };
      }
      return { recordset: [] };
    });
    const res = await request(app).get("/api/submissions/summary").set("x-test-role", "school_staff");
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(0);
  });
});
