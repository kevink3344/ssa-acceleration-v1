import { describe, expect, it } from "vitest";
import { deriveEditEffects, type EditSnapshot } from "./submission-edit.js";
import type { WindowRangeRow } from "./windows.js";

const ranges: WindowRangeRow[] = [
  {
    id: 10,
    window_id: 3,
    school_year: "2026-2027",
    name: "Standard",
    calendar_types: "Traditional,Modified,Early College,Year Round,Track 1,Track 2,Track 3,Leadership",
    opens_at: new Date("2027-01-04T08:00:00Z"),
    closes_at: new Date("2027-01-22T23:59:59Z"),
    is_active: true
  },
  {
    id: 11,
    window_id: 3,
    school_year: "2026-2027",
    name: "Track 4",
    calendar_types: "Track 4",
    opens_at: new Date("2027-01-25T08:00:00Z"),
    closes_at: new Date("2027-02-12T23:59:59Z"),
    is_active: true
  }
];

const before: EditSnapshot = {
  studentId: "1049283",
  requestArea: "Math",
  calendarType: "Traditional",
  receivedAt: new Date("2027-01-10T12:00:00Z"),
  isDuplicate: false
};

describe("deriveEditEffects", () => {
  it("re-evaluates the window when Date Received moves outside it", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-30T12:00:00Z" }, ranges);
    expect(effects.receivedAtChanged).toBe(true);
    expect(effects.windowStatus).toBe("outside");
  });

  it("marks a moved Date Received inside the Track 4 window when the calendar is Track 4", () => {
    const effects = deriveEditEffects({ ...before, calendarType: "Track 4" }, { receivedAt: "2027-01-30T12:00:00Z" }, ranges);
    expect(effects.windowStatus).toBe("within");
  });

  it("does not re-evaluate the window when only Calendar Type changes", () => {
    const effects = deriveEditEffects(before, { calendarType: "Track 4" }, ranges);
    expect(effects.windowStatus).toBeNull();
    expect(effects.receivedAtChanged).toBe(false);
  });

  it("treats an unchanged Date Received as no change", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-10T12:00:00.000Z" }, ranges);
    expect(effects.receivedAtChanged).toBe(false);
    expect(effects.windowStatus).toBeNull();
  });

  it("marks the window outside when no window row exists", () => {
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-10T12:00:00Z" }, []);
    expect(effects.windowStatus).toBeNull();
    const moved = deriveEditEffects(before, { receivedAt: "2027-01-11T12:00:00Z" }, []);
    expect(moved.windowStatus).toBe("outside");
  });

  it("flags Student ID changes for re-verification and duplicate recompute", () => {
    const effects = deriveEditEffects(before, { studentId: "9999999" }, []);
    expect(effects.studentIdChanged).toBe(true);
    expect(effects.duplicateInputsChanged).toBe(true);
  });

  it("flags Request Area changes for duplicate recompute only", () => {
    const effects = deriveEditEffects(before, { requestArea: "ELA" }, []);
    expect(effects.studentIdChanged).toBe(false);
    expect(effects.duplicateInputsChanged).toBe(true);
  });

  it("leaves derived fields alone for unrelated edits", () => {
    const effects = deriveEditEffects(before, {}, []);
    expect(effects.studentIdChanged).toBe(false);
    expect(effects.receivedAtChanged).toBe(false);
    expect(effects.duplicateInputsChanged).toBe(false);
    expect(effects.windowStatus).toBeNull();
  });

  it("marks a moved Date Received inside an exception window as within and records the exception", () => {
    const exceptions = [
      {
        id: 10,
        name: "Transfer exception",
        school_year: "2026-2027",
        opens_at: new Date("2027-02-20T00:00:00Z"),
        closes_at: new Date("2027-03-05T23:59:59Z"),
        is_active: true
      }
    ];
    const effects = deriveEditEffects(before, { receivedAt: "2027-02-25T12:00:00Z" }, ranges, exceptions);
    expect(effects.windowStatus).toBe("within");
    expect(effects.exceptionWindowId).toBe(10);
  });

  it("does not use an exception window when the yearly window already says within", () => {
    const exceptions = [
      {
        id: 10,
        name: "Transfer exception",
        school_year: "2026-2027",
        opens_at: new Date("2027-01-01T00:00:00Z"),
        closes_at: new Date("2027-01-31T23:59:59Z"),
        is_active: true
      }
    ];
    const effects = deriveEditEffects(before, { receivedAt: "2027-01-15T12:00:00Z" }, ranges, exceptions);
    expect(effects.windowStatus).toBe("within");
    expect(effects.exceptionWindowId).toBeNull();
  });
});
