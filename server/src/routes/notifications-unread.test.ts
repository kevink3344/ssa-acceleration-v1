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
      req.auth = {
        userId: 42,
        role: "ssa_staff",
        schoolId: null,
        email: "staff@example.com",
        firstName: "Test",
        lastName: "Staff",
        actingAs: null
      };
      next();
    }
  };
});

import { notificationsRouter } from "./notifications.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/notifications", notificationsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = makeApp();

beforeEach(() => {
  poolQuery.mockReset();
});

describe("POST /api/notifications/:id/unread", () => {
  it("clears read_at for the caller's notification", async () => {
    let sql = "";
    poolQuery.mockImplementation(async (text: string) => {
      sql = text;
      return { recordset: [{ id: 7 }] };
    });

    const res = await request(app).post("/api/notifications/7/unread").send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(sql).toMatch(/SET read_at = NULL/);
  });

  it("returns 404 when the notification is not the caller's", async () => {
    poolQuery.mockImplementation(async () => ({ recordset: [] }));
    const res = await request(app).post("/api/notifications/7/unread").send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
