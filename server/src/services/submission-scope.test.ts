import { describe, expect, it } from "vitest";
import { canAccessSchool, scopedSchoolId } from "./submission-scope.js";

describe("school scoping", () => {
  it("pins school staff to their own school even when another is requested", () => {
    expect(scopedSchoolId({ role: "school_staff", schoolId: 7 }, 99)).toBe(7);
    expect(scopedSchoolId({ role: "school_staff", schoolId: 7 })).toBe(7);
  });

  it("falls back to an impossible id for school staff with no school", () => {
    expect(scopedSchoolId({ role: "school_staff", schoolId: null }, 99)).toBe(-1);
  });

  it("lets SSA staff see every school or a requested one", () => {
    expect(scopedSchoolId({ role: "ssa_staff", schoolId: null })).toBeNull();
    expect(scopedSchoolId({ role: "ssa_admin", schoolId: null }, 42)).toBe(42);
  });

  it("blocks school staff from another school's row", () => {
    expect(canAccessSchool({ role: "school_staff", schoolId: 7 }, 8)).toBe(false);
    expect(canAccessSchool({ role: "school_staff", schoolId: 7 }, null)).toBe(false);
    expect(canAccessSchool({ role: "school_staff", schoolId: 7 }, 7)).toBe(true);
  });

  it("lets SSA staff access any row", () => {
    expect(canAccessSchool({ role: "ssa_staff", schoolId: null }, 8)).toBe(true);
    expect(canAccessSchool({ role: "ssa_admin", schoolId: null }, null)).toBe(true);
  });
});
