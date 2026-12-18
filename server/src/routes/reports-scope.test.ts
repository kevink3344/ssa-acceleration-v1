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

import { reportsRouter } from "./reports.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use("/api/reports", reportsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const summaryRow = {
  total: 3,
  qualified: 1,
  not_qualified: 1,
  awaiting: 1,
  flagged: 1,
  reviewed: 0,
  duplicates: 0,
  schools: 1
};

describe("reports school scoping", () => {
  beforeEach(() => {
    poolQuery.mockReset();
  });

  it("pins school staff to their own school and flags the summary as mine", async () => {
    poolQuery.mockResolvedValue({ recordset: [summaryRow] });
    const res = await request(makeApp()).get("/api/reports/summary").set("x-test-role", "school_staff");

    expect(res.status).toBe(200);
    expect(res.body.mine).toBe(true);
    const [sql, params] = poolQuery.mock.calls[0] as [string, Record<string, unknown>];
    expect(sql).toContain("s.school_id = @scopeSchool");
    expect(params["scopeSchool"]).toBe(7);
    expect(params["schoolId"]).toBeUndefined();
  });

  it("lets SSA staff narrow a report to one school", async () => {
    poolQuery.mockResolvedValue({ recordset: [summaryRow] });
    const res = await request(makeApp())
      .get("/api/reports/summary?schoolId=12&schoolYear=2026-27")
      .set("x-test-role", "ssa_staff");

    expect(res.status).toBe(200);
    expect(res.body.mine).toBe(false);
    const [sql, params] = poolQuery.mock.calls[0] as [string, Record<string, unknown>];
    expect(sql).toContain("s.school_id = @schoolId");
    expect(params["schoolId"]).toBe(12);
    expect(params["schoolYear"]).toBe("2026-27");
  });

  it("ignores a schoolId from school staff so they cannot see another school", async () => {
    poolQuery.mockResolvedValue({ recordset: [summaryRow] });
    await request(makeApp()).get("/api/reports/summary?schoolId=12").set("x-test-role", "school_staff");

    const [sql, params] = poolQuery.mock.calls[0] as [string, Record<string, unknown>];
    expect(sql).toContain("s.school_id = @scopeSchool");
    expect(sql).not.toContain("@schoolId");
    expect(params["schoolId"]).toBeUndefined();
  });

  it("applies the school filter to the weekly and calendar reports too", async () => {
    poolQuery.mockResolvedValue({ recordset: [] });
    await request(makeApp()).get("/api/reports/by-week?schoolId=12").set("x-test-role", "ssa_admin");
    await request(makeApp()).get("/api/reports/by-calendar?schoolId=12").set("x-test-role", "ssa_admin");

    for (const [sql, params] of poolQuery.mock.calls as Array<[string, Record<string, unknown>]>) {
      expect(sql).toContain("s.school_id = @schoolId");
      expect(params["schoolId"]).toBe(12);
    }
  });
});
