import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const poolQuery = vi.fn();

vi.mock("../db/pool.js", () => ({
  query: (...args: unknown[]) => poolQuery(...args),
  getPool: vi.fn()
}));

import { statsRouter } from "./stats.js";
import { errorHandler, notFoundHandler } from "../middleware/errors.js";

function makeApp() {
  const app = express();
  app.use("/api/stats", statsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  poolQuery.mockReset();
});

describe("GET /api/stats", () => {
  it("never counts test records in the public submission total", async () => {
    const sqls: string[] = [];
    poolQuery.mockImplementation(async (text: string) => {
      sqls.push(text);
      if (text.includes("dbo.schools")) return { recordset: [{ n: 12 }] };
      return { recordset: [{ n: 0 }] };
    });
    const res = await request(makeApp()).get("/api/stats");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schools: 12, submissions: 0 });
    expect(sqls.some((s) => /record_mode IS NULL OR record_mode = 'production'/.test(s))).toBe(true);
  });

  it("falls back to counting everything when record_mode does not exist yet", async () => {
    poolQuery.mockImplementation(async (text: string) => {
      if (text.includes("dbo.schools")) return { recordset: [{ n: 12 }] };
      if (/record_mode/.test(text)) {
        const err = new Error("Invalid column name 'record_mode'.") as Error & { number?: number };
        err.number = 207;
        throw err;
      }
      return { recordset: [{ n: 4 }] };
    });
    const res = await request(makeApp()).get("/api/stats");
    expect(res.status).toBe(200);
    expect(res.body.submissions).toBe(4);
  });
});
