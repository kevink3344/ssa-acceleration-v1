import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";

const poolQuery = vi.fn();
const auditMock = vi.fn(async () => undefined);
const findUserByIdMock = vi.fn();
const setPasswordHashMock = vi.fn(async () => undefined);
const revokeAllRefreshTokensMock = vi.fn(async () => undefined);
const hashPasswordMock = vi.fn(async () => "new-hash");

vi.mock("../db/pool.js", () => ({
  query: (...args: unknown[]) => poolQuery(...args),
  getPool: vi.fn()
}));
vi.mock("../auth/audit.js", () => ({ audit: (...args: unknown[]) => auditMock(...(args as [])) }));
vi.mock("../auth/crypto.js", () => ({ hashPassword: (...args: unknown[]) => hashPasswordMock(...(args as [])) }));
vi.mock("../auth/users-repo.js", () => ({
  approveUser: vi.fn(),
  createUser: vi.fn(),
  findUserByEmailNormalized: vi.fn(),
  findUserById: (...args: unknown[]) => findUserByIdMock(...(args as [])),
  listUsers: vi.fn(),
  rejectUser: vi.fn(),
  setPasswordHash: (...args: unknown[]) => setPasswordHashMock(...(args as [])),
  toPublicUser: (u: unknown) => u,
  updateUserFields: vi.fn()
}));
vi.mock("../auth/tokens-repo.js", () => ({
  revokeAllRefreshTokens: (...args: unknown[]) => revokeAllRefreshTokensMock(...(args as []))
}));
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

import { usersRouter } from "./users.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/users", usersRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const target = { id: 9, email: "person@example.com", role: "school_staff", status: "active" };

beforeEach(() => {
  auditMock.mockClear();
  setPasswordHashMock.mockClear();
  revokeAllRefreshTokensMock.mockClear();
  hashPasswordMock.mockClear();
  findUserByIdMock.mockReset().mockResolvedValue(target);
});

describe("POST /api/users/:id/reset-password", () => {
  it("lets SSA staff set a new password, revoke sessions, and audit", async () => {
    const res = await request(makeApp())
      .post("/api/users/9/reset-password")
      .set("x-test-role", "ssa_staff")
      .send({ password: "NewPass1!" });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/Password reset/);
    expect(hashPasswordMock).toHaveBeenCalledWith("NewPass1!");
    expect(setPasswordHashMock).toHaveBeenCalledWith(9, "new-hash");
    expect(revokeAllRefreshTokensMock).toHaveBeenCalledWith(9);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.password_reset_by_staff", entityId: 9, actorUserId: 1 }),
      expect.any(Function)
    );
  });

  it("lets SSA admins reset a password too", async () => {
    const res = await request(makeApp())
      .post("/api/users/9/reset-password")
      .set("x-test-role", "ssa_admin")
      .send({ password: "NewPass1!" });
    expect(res.status).toBe(200);
  });

  it("forbids school staff", async () => {
    const res = await request(makeApp())
      .post("/api/users/9/reset-password")
      .set("x-test-role", "school_staff")
      .send({ password: "NewPass1!" });
    expect(res.status).toBe(403);
    expect(setPasswordHashMock).not.toHaveBeenCalled();
  });

  it("rejects a weak password via schema validation", async () => {
    const res = await request(makeApp())
      .post("/api/users/9/reset-password")
      .send({ password: "short" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(setPasswordHashMock).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown user", async () => {
    findUserByIdMock.mockResolvedValue(null);
    const res = await request(makeApp())
      .post("/api/users/999/reset-password")
      .send({ password: "NewPass1!" });
    expect(res.status).toBe(404);
    expect(setPasswordHashMock).not.toHaveBeenCalled();
  });
});
