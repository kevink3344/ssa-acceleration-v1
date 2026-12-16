import { describe, expect, it } from "vitest";
import { deriveEditEffects, type EditSnapshot } from "./submission-edit.js";
import type { WindowRow } from "./windows.js";

const window: WindowRow = {
  id: 3,
  school_year: "2026-2027",
  standard_opens: new Date("2027-01-04T08:00:00Z"),
  standard_closes: new Date("2027-01-22T23:59:59Z"),
  track4_opens: new Date("2027-01-25T08:00:00Z"),
  track4_closes: new Date("2027-02-12T23:59:59Z"),
  is_active: true
};

const before: EditSnapshot = {
  studentId: "1049283",
  requestArea: "Math",
  calendarType: "Traditional",
  receivedAt: new Date("2027-01-10T12:00:00Z"),
  isDuplicate: false
};

describe("deriveEditEffects", () => {
  it("re-evaluates the window when Date Received moves outside it", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-30T12:00:00Z" }, window);
    expect(effects.receivedAtChanged).toBe(true);
    expect(effects.windowStatus).toBe("outside");
  });

  it("marks a moved Date Received inside the Track 4 window when the calendar is Track 4", () => {
    const effects = deriveEditEffects({ ...before, calendarType: "Track 4" }, { receivedAt: "2027-01-30T12:00:00Z" }, window);
    expect(effects.windowStatus).toBe("within");
  });

  it("does not re-evaluate the window when only Calendar Type changes", () => {
    const effects = deriveEditEffects(before, { calendarType: "Track 4" }, window);
    expect(effects.windowStatus).toBeNull();
    expect(effects.receivedAtChanged).toBe(false);
  });

  it("treats an unchanged Date Received as no change", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-10T12:00:00.000Z" }, window);
    expect(effects.receivedAtChanged).toBe(false);
    expect(effects.windowStatus).toBeNull();
  });

  it("marks the window outside when no window row exists", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-10T12:00:00Z" }, null);
    expect(effects.windowStatus).toBeNull();
    const moved = deriveEditEffects(before, { receivedAt: "2027-01-11T12:00:00Z" }, null);
    expect(moved.windowStatus).toBe("outside");
  });

  it("flags Student ID changes for re-verification and duplicate recompute", () => {
    const effects = deriveEditEffects(before, { studentId: "9999999" }, null);
    expect(effects.studentIdChanged).toBe(true);
    expect(effects.duplicateInputsChanged).toBe(true);
  });

  it("flags Request Area changes for duplicate recompute only", () => {
    const effects = deriveEditEffects(before, { requestArea: "ELA" }, null);
    expect(effects.studentIdChanged).toBe(false);
    expect(effects.duplicateInputsChanged).toBe(true);
  });

  it("leaves derived fields alone for unrelated edits", () => {
    const effects = deriveEditEffects(before, {}, null);
    expect(effects.studentIdChanged).toBe(false);
    expect(effects.receivedAtChanged).toBe(false);
    expect(effects.duplicateInputsChanged).toBe(false);
    expect(effects.windowStatus).toBeNull();
  });
});
