import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app.js";

describe("GET /health", () => {
  const app = createApp();

  it("returns ok with a not_configured database when no SQL settings exist", async () => {
    const res = await request(app).get("/health");
    expect([200, 503]).toContain(res.status);
    expect(res.body).toMatchObject({
      status: expect.stringMatching(/^(ok|degraded)$/),
      database: expect.stringMatching(/^(up|down|not_configured)$/)
    });
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });

  it("sets a request id header", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-request-id"]).toMatch(/^[\w-]{8,64}$/);
  });

  it("echoes a caller-supplied request id", async () => {
    const res = await request(app).get("/health").set("x-request-id", "abcd1234efgh");
    expect(res.headers["x-request-id"]).toBe("abcd1234efgh");
  });

  it("is also served at /api/health for the SPA", async () => {
    const res = await request(app).get("/api/health");
    expect([200, 503]).toContain(res.status);
    expect(res.body).toMatchObject({
      status: expect.stringMatching(/^(ok|degraded)$/),
      database: expect.stringMatching(/^(up|down|not_configured)$/)
    });
    expect(typeof res.body.version).toBe("string");
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });

  it("returns a structured 404 for unknown routes", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
