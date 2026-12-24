import { describe, expect, it } from "vitest";
import { canSeeTestRecords, isTestRecord, recordModeFilter } from "./record-mode.js";

describe("record mode", () => {
  it("lets only SSA administrators see test records", () => {
    expect(canSeeTestRecords({ role: "ssa_admin" })).toBe(true);
    expect(canSeeTestRecords({ role: "ssa_staff" })).toBe(false);
    expect(canSeeTestRecords({ role: "school_staff" })).toBe(false);
  });

  it("returns no filter for SSA administrators", () => {
    expect(recordModeFilter({ role: "ssa_admin" })).toBeNull();
  });

  it("hides test records from staff, keeping NULL and production rows", () => {
    const filter = recordModeFilter({ role: "ssa_staff" });
    expect(filter).toBe("(s.record_mode IS NULL OR s.record_mode = 'production')");
    expect(recordModeFilter({ role: "school_staff" }, "submissions")).toBe(
      "(submissions.record_mode IS NULL OR submissions.record_mode = 'production')"
    );
  });

  it("treats only 'test' as a test record", () => {
    expect(isTestRecord({ record_mode: "test" })).toBe(true);
    expect(isTestRecord({ record_mode: "production" })).toBe(false);
    expect(isTestRecord({ record_mode: null })).toBe(false);
    expect(isTestRecord({})).toBe(false);
  });
});
