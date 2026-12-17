import { describe, expect, it } from "vitest";
import { canShareWith, shareNotificationBody, submissionLinkPath, type ShareCaller } from "./submission-share.js";

const schoolStaff: ShareCaller = { userId: 1, role: "school_staff", schoolId: 7 };
const ssaStaff: ShareCaller = { userId: 2, role: "ssa_staff", schoolId: null };
const ssaAdmin: ShareCaller = { userId: 3, role: "ssa_admin", schoolId: null };

describe("canShareWith", () => {
  it("lets school staff share with staff at their own school", () => {
    expect(
      canShareWith(schoolStaff, { id: 10, role: "school_staff", schoolId: 7, status: "active" })
    ).toBe(true);
  });

  it("blocks school staff from sharing with another school's staff", () => {
    expect(
      canShareWith(schoolStaff, { id: 10, role: "school_staff", schoolId: 8, status: "active" })
    ).toBe(false);
  });

  it("lets school staff share with SSA admins and SSA staff", () => {
    expect(canShareWith(schoolStaff, { id: 11, role: "ssa_admin", schoolId: null, status: "active" })).toBe(true);
    expect(canShareWith(schoolStaff, { id: 12, role: "ssa_staff", schoolId: null, status: "active" })).toBe(true);
  });

  it("lets SSA staff and admins share with anyone active", () => {
    const target = { id: 20, role: "school_staff" as const, schoolId: 99, status: "active" };
    expect(canShareWith(ssaStaff, target)).toBe(true);
    expect(canShareWith(ssaAdmin, target)).toBe(true);
  });

  it("never allows sharing with yourself", () => {
    expect(canShareWith(ssaAdmin, { id: 3, role: "ssa_admin", schoolId: null, status: "active" })).toBe(false);
    expect(canShareWith(schoolStaff, { id: 1, role: "school_staff", schoolId: 7, status: "active" })).toBe(false);
  });

  it("never allows sharing with an inactive user", () => {
    expect(canShareWith(ssaAdmin, { id: 30, role: "ssa_staff", schoolId: null, status: "disabled" })).toBe(false);
    expect(canShareWith(ssaAdmin, { id: 31, role: "school_staff", schoolId: 7, status: "pending_approval" })).toBe(false);
  });
});

describe("share notification helpers", () => {
  it("builds the link path the Submissions grid opens", () => {
    expect(submissionLinkPath(42)).toBe("/submissions?submissionId=42");
  });

  it("prefixes the body with who shared it", () => {
    expect(shareNotificationBody("Jane Doe")).toBe("Shared by Jane Doe");
  });

  it("appends a trimmed note when present", () => {
    expect(shareNotificationBody("Jane Doe", "  Please review  ")).toBe("Shared by Jane Doe · Please review");
    expect(shareNotificationBody("Jane Doe", "   ")).toBe("Shared by Jane Doe");
  });

  it("caps the body at 500 characters", () => {
    expect(shareNotificationBody("Jane Doe", "x".repeat(600)).length).toBe(500);
  });
});
