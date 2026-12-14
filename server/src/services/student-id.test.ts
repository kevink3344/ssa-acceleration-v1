import { describe, expect, it } from "vitest";
import { mergeResults, type EndpointResult } from "./student-id.js";

function result(name: string, status: EndpointResult["status"], extra: Partial<EndpointResult> = {}): EndpointResult {
  return {
    webhookId: name.length,
    webhookName: name,
    status,
    canvasId: null,
    latencyMs: 100,
    error: null,
    ...extra
  };
}

describe("mergeResults", () => {
  it("returns unverified when nothing was called", () => {
    expect(mergeResults([]).status).toBe("unverified");
  });

  it("verifies when any endpoint says Yes", () => {
    const merged = mergeResults([result("Production", "invalid"), result("Test", "verified", { canvasId: "C1" })]);
    expect(merged.status).toBe("verified");
    expect(merged.canvasId).toBe("C1");
  });

  it("is invalid when no endpoint verifies but one says No", () => {
    const merged = mergeResults([result("Production", "error"), result("Test", "invalid")]);
    expect(merged.status).toBe("invalid");
  });

  it("is an error when every endpoint failed", () => {
    const merged = mergeResults([
      result("Production", "error", { error: "HTTP 500" }),
      result("Test", "error", { error: "timeout" })
    ]);
    expect(merged.status).toBe("error");
    expect(merged.error).toBe("HTTP 500");
  });

  it("reports the slowest endpoint as the latency", () => {
    const merged = mergeResults([
      result("Production", "invalid", { latencyMs: 200 }),
      result("Test", "invalid", { latencyMs: 900 })
    ]);
    expect(merged.latencyMs).toBe(900);
  });

  it("keeps every endpoint's answer so a disagreement stays visible", () => {
    const results = [result("Production", "invalid"), result("Test", "verified")];
    expect(mergeResults(results).status).toBe("verified");
    expect(results.map((r) => r.status)).toEqual(["invalid", "verified"]);
  });
});
