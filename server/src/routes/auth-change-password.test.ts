import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import type * as AuthMiddleware from "../middleware/auth.js";

const auditMock = vi.fn(async () => undefined);
const findUserByIdMock = vi.fn();
const changePasswordHashMock = vi.fn(async () => undefined);
const verifyPasswordMock = vi.fn();
const hashPasswordMock = vi.fn(async () => "new-hash");
const hashTokenMock = vi.fn((raw: string) => `hashed:${raw}`);

vi.mock("../db/pool.js", () => ({ query: vi.fn(), getPool: vi.fn() }));
vi.mock("../auth/audit.js", () => ({ audit: (...args: unknown[]) => auditMock(...(args as [])) }));
vi.mock("../auth/users-repo.js", () => ({
  approveUser: vi.fn(),
  changePasswordHash: (...args: unknown[]) => changePasswordHashMock(...(args as [])),
  createUser: vi.fn(),
  findUserByEmailNormalized: vi.fn(),
  findUserById: (...args: unknown[]) => findUserByIdMock(...(args as [])),
  markEmailVerified: vi.fn(),
  recordLoginFailure: vi.fn(),
  recordLoginSuccess: vi.fn(),
  setPasswordHash: vi.fn(),
  toPublicUser: (u: unknown) => u
}));
vi.mock("../auth/crypto.js", () => ({
  hashPassword: (...args: unknown[]) => hashPasswordMock(...(args as [])),
  hashToken: (raw: string) => hashTokenMock(raw),
  signAccessToken: vi.fn(),
  verifyPassword: (...args: unknown[]) => verifyPasswordMock(...(args as []))
}));
vi.mock("../auth/tokens-repo.js", () => ({
  consumeToken: vi.fn(),
  issueRefreshToken: vi.fn(),
  issueToken: vi.fn(),
  revokeAllRefreshTokens: vi.fn(),
  revokeRefreshToken: vi.fn(),
  rotateRefreshToken: vi.fn()
}));
vi.mock("../services/notifications.js", () => ({ notifyAdmins: vi.fn() }));
vi.mock("../services/auto-approve.js", () => ({ getAutoApproveSetting: vi.fn() }));
vi.mock("../middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof AuthMiddleware>("../middleware/auth.js");
  return {
    ...actual,
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      req.auth = {
        userId: 42,
        role: "school_staff",
        schoolId: 7,
        email: "staff@example.com",
        firstName: "Test",
        lastName: "Staff",
        actingAs: req.header("x-test-acting-as") ? { adminId: 1, adminEmail: "admin@example.com" } : null
      };
      next();
    }
  };
});

import { authRouter } from "./auth.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const user = {
  id: 42,
  email: "staff@example.com",
  password_hash: "old-hash",
  role: "school_staff",
  school_id: 7,
  status: "active"
};

const validBody = { currentPassword: "OldPassword!2027", newPassword: "NewPassword!2027" };

beforeEach(() => {
  auditMock.mockClear();
  changePasswordHashMock.mockClear();
  hashPasswordMock.mockClear();
  hashTokenMock.mockClear();
  findUserByIdMock.mockReset().mockResolvedValue(user);
  verifyPasswordMock.mockReset().mockImplementation(async (plain: string, hash: string) => {
    if (hash === "old-hash") return plain === "OldPassword!2027";
    return plain === "NewPassword!2027";
  });
});

describe("POST /api/auth/change-password", () => {
  it("updates the password, keeps the caller's refresh token, and audits", async () => {
    const res = await request(makeApp())
      .post("/api/auth/change-password")
      .set("cookie", "ssa_refresh=caller-token")
      .send(validBody);

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/Password updated/);
    expect(hashPasswordMock).toHaveBeenCalledWith("NewPassword!2027");
    expect(changePasswordHashMock).toHaveBeenCalledWith(42, "new-hash", "hashed:caller-token");
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.password_changed", entityId: 42 }),
      expect.any(Function)
    );
  });

  it("revokes every session when the refresh cookie is absent", async () => {
    const res = await request(makeApp()).post("/api/auth/change-password").send(validBody);
    expect(res.status).toBe(200);
    expect(changePasswordHashMock).toHaveBeenCalledWith(42, "new-hash", null);
  });

  it("rejects a wrong current password without changing anything", async () => {
    const res = await request(makeApp())
      .post("/api/auth/change-password")
      .send({ ...validBody, currentPassword: "WrongPassword!2027" });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INVALID_PASSWORD");
    expect(changePasswordHashMock).not.toHaveBeenCalled();
  });

  it("rejects a new password that matches the current one", async () => {
    const res = await request(makeApp())
      .post("/api/auth/change-password")
      .send({ currentPassword: "OldPassword!2027", newPassword: "OldPassword!2027" });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("PASSWORD_UNCHANGED");
    expect(changePasswordHashMock).not.toHaveBeenCalled();
  });

  it("rejects a weak new password via schema validation", async () => {
    const res = await request(makeApp())
      .post("/api/auth/change-password")
      .send({ currentPassword: "OldPassword!2027", newPassword: "short" });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(changePasswordHashMock).not.toHaveBeenCalled();
  });

  it("blocks changing a password while viewing as another user", async () => {
    const res = await request(makeApp())
      .post("/api/auth/change-password")
      .set("x-test-acting-as", "1")
      .send(validBody);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(changePasswordHashMock).not.toHaveBeenCalled();
  });
});
