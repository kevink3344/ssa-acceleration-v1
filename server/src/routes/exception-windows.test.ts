import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);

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
        userId: 1,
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

import { exceptionWindowsRouter } from "./exception-windows.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/windows/exceptions", exceptionWindowsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const row = {
  id: 10,
  name: "Transfer exception",
  school_year: "2026-2027",
  opens_at: new Date("2027-02-20T00:00:00Z"),
  closes_at: new Date("2027-03-05T23:59:59Z"),
  is_active: true,
  notes: null,
  created_by_user_id: 1,
  created_at: new Date("2026-12-18T00:00:00Z"),
  updated_at: new Date("2026-12-18T00:00:00Z")
};

beforeEach(() => {
  poolQuery.mockReset();
  auditMock.mockClear();
});

describe("exception windows API", () => {
  it("lists exception windows for a year", async () => {
    poolQuery.mockResolvedValue({ recordset: [row] });
    const res = await request(makeApp()).get("/api/windows/exceptions?schoolYear=2026-2027");
    expect(res.status).toBe(200);
    expect(res.body.exceptions).toHaveLength(1);
    expect(res.body.exceptions[0]).toMatchObject({ id: 10, name: "Transfer exception", schoolYear: "2026-2027" });
  });

  it("forbids school staff", async () => {
    const res = await request(makeApp())
      .post("/api/windows/exceptions")
      .set("x-test-role", "school_staff")
      .send({ name: "Transfer exception", schoolYear: "2026-2027", opensAt: "2027-02-20T00:00:00Z", closesAt: "2027-03-05T23:59:59Z" });
    expect(res.status).toBe(403);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it("creates an exception window and audits it", async () => {
    poolQuery.mockResolvedValue({ recordset: [row] });
    const res = await request(makeApp())
      .post("/api/windows/exceptions")
      .send({ name: "Transfer exception", schoolYear: "2026-2027", opensAt: "2027-02-20T00:00:00Z", closesAt: "2027-03-05T23:59:59Z" });
    expect(res.status).toBe(201);
    expect(res.body.exception).toMatchObject({ id: 10, name: "Transfer exception" });
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "exception_window.created", entityId: 10 }),
      expect.any(Function)
    );
  });

  it("rejects a close date before the open date", async () => {
    const res = await request(makeApp())
      .post("/api/windows/exceptions")
      .send({ name: "Bad", schoolYear: "2026-2027", opensAt: "2027-03-05T23:59:59Z", closesAt: "2027-02-20T00:00:00Z" });
    expect(res.status).toBe(422);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it("updates an exception window", async () => {
    poolQuery.mockResolvedValueOnce({ recordset: [row] }).mockResolvedValueOnce({ recordset: [{ ...row, is_active: false }] });
    const res = await request(makeApp()).patch("/api/windows/exceptions/10").send({ isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.exception.isActive).toBe(false);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "exception_window.updated", entityId: 10 }),
      expect.any(Function)
    );
  });

  it("returns 404 for an unknown exception window", async () => {
    poolQuery.mockResolvedValue({ recordset: [] });
    const res = await request(makeApp()).patch("/api/windows/exceptions/999").send({ name: "Nope" });
    expect(res.status).toBe(404);
  });
});
