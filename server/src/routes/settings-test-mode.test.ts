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
vi.mock("../auth/audit.js", () => ({
  audit: (...args: unknown[]) => auditMock(...(args as []))
}));
vi.mock("../middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof AuthMiddleware>("../middleware/auth.js");
  return {
    ...actual,
    requireAuth: (req: Request, _res: Response, next: NextFunction) => {
      req.auth = {
        userId: 42,
        role: "ssa_admin",
        schoolId: null,
        email: "admin@example.com",
        firstName: "Test",
        lastName: "Admin",
        actingAs: null
      };
      next();
    }
  };
});

import { settingsRouter } from "./settings.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/settings", settingsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

let store: Record<string, string | null>;

function installStore() {
  poolQuery.mockImplementation(async (sql: string, params: Record<string, unknown> = {}) => {
    if (sql.includes("MERGE dbo.settings")) {
      store[String(params["key"])] = (params["value"] as string | null) ?? null;
      return { recordset: [] };
    }
    if (sql.includes("SELECT setting_key, setting_value")) {
      const keys = Object.keys(store).filter((k) => sql.includes(`'${k}'`));
      return { recordset: keys.map((k) => ({ setting_key: k, setting_value: store[k] })) };
    }
    return { recordset: [] };
  });
}

describe("settings test mode", () => {
  beforeEach(() => {
    store = {};
    poolQuery.mockReset();
    auditMock.mockClear();
    installStore();
  });

  it("defaults to off", async () => {
    const res = await request(makeApp()).get("/api/settings");
    expect(res.status).toBe(200);
    expect(res.body.settings.testMode).toBe(false);
  });

  it("saves the toggle and audits the change", async () => {
    const res = await request(makeApp()).put("/api/settings").send({ testMode: true });
    expect(res.status).toBe(200);
    expect(res.body.settings.testMode).toBe(true);
    expect(store["test_mode"]).toBe("1");
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.test_mode_updated",
        before: { testMode: false },
        after: { testMode: true }
      }),
      expect.any(Function)
    );
  });

  it("turns back off", async () => {
    store["test_mode"] = "1";
    const res = await request(makeApp()).put("/api/settings").send({ testMode: false });
    expect(res.status).toBe(200);
    expect(res.body.settings.testMode).toBe(false);
    expect(store["test_mode"]).toBe("0");
  });
});
