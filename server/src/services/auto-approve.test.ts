import { describe, expect, it } from "vitest";
import { evaluateAutoApprove } from "./auto-approve.js";

describe("evaluateAutoApprove", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");

  it("is off when the toggle is absent or 0", () => {
    expect(evaluateAutoApprove(null, null, now)).toEqual({ enabled: false, until: null, active: false });
    expect(evaluateAutoApprove("0", null, now).active).toBe(false);
  });

  it("is active when on with no end time", () => {
    expect(evaluateAutoApprove("1", null, now)).toEqual({ enabled: true, until: null, active: true });
  });

  it("is active when on with an end time in the future", () => {
    const setting = evaluateAutoApprove("1", "2026-12-20T00:00:00Z", now);
    expect(setting.enabled).toBe(true);
    expect(setting.active).toBe(true);
    expect(setting.until).toBe("2026-12-20T00:00:00.000Z");
  });

  it("is expired when the end time has passed", () => {
    const setting = evaluateAutoApprove("1", "2026-12-15T00:00:00Z", now);
    expect(setting.enabled).toBe(true);
    expect(setting.active).toBe(false);
  });

  it("treats a corrupt end time as no end time", () => {
    expect(evaluateAutoApprove("1", "not-a-date", now)).toEqual({ enabled: true, until: null, active: true });
  });
});
