import { describe, expect, it } from "vitest";
import {
  evaluateWindowRange,
  findExceptionWindow,
  findWindowRange,
  schoolYearForDate,
  springLabel,
  windowRangeStatus,
  windowStatus,
  type WindowRangeRow
} from "../services/windows.js";

function row(overrides: Partial<Parameters<typeof windowStatus>[0]> = {}) {
  return {
    id: 1,
    school_year: "2026-2027",
    standard_opens: new Date("2027-01-04T08:00:00Z"),
    standard_closes: new Date("2027-01-22T23:59:59Z"),
    track4_opens: new Date("2027-01-25T08:00:00Z"),
    track4_closes: new Date("2027-02-12T23:59:59Z"),
    is_active: true,
    notes: null,
    updated_at: new Date("2026-11-18T00:00:00Z"),
    ...overrides
  };
}

describe("windowStatus", () => {
  it("is upcoming before the first window", () => {
    expect(windowStatus(row(), new Date("2026-12-13T00:00:00Z"))).toBe("upcoming");
  });

  it("is open inside the standard window", () => {
    expect(windowStatus(row(), new Date("2027-01-10T12:00:00Z"))).toBe("open");
  });

  it("is closed between the two windows", () => {
    expect(windowStatus(row(), new Date("2027-01-24T00:00:00Z"))).toBe("closed");
  });

  it("is open inside the Track 4 window", () => {
    expect(windowStatus(row(), new Date("2027-01-30T00:00:00Z"))).toBe("open");
  });

  it("is closed after the last window", () => {
    expect(windowStatus(row(), new Date("2027-03-01T00:00:00Z"))).toBe("closed");
  });

  it("treats the closing instant as open", () => {
    expect(windowStatus(row(), new Date("2027-01-22T23:59:59Z"))).toBe("open");
  });
});

describe("findExceptionWindow", () => {
  const exceptions = [
    {
      id: 10,
      name: "Transfer exception",
      school_year: "2026-2027",
      opens_at: new Date("2027-02-20T00:00:00Z"),
      closes_at: new Date("2027-03-05T23:59:59Z"),
      is_active: true
    },
    {
      id: 11,
      name: "Inactive exception",
      school_year: "2026-2027",
      opens_at: new Date("2027-02-20T00:00:00Z"),
      closes_at: new Date("2027-03-05T23:59:59Z"),
      is_active: false
    }
  ];

  it("matches an active exception covering the received time", () => {
    expect(findExceptionWindow(exceptions, new Date("2027-02-25T12:00:00Z"))?.id).toBe(10);
  });

  it("counts the closing instant as inside", () => {
    expect(findExceptionWindow(exceptions, new Date("2027-03-05T23:59:59Z"))?.id).toBe(10);
  });

  it("returns null outside every exception range", () => {
    expect(findExceptionWindow(exceptions, new Date("2027-01-10T12:00:00Z"))).toBeNull();
    expect(findExceptionWindow(exceptions, new Date("2027-03-06T00:00:00Z"))).toBeNull();
  });

  it("ignores inactive exceptions", () => {
    expect(findExceptionWindow([exceptions[1]!], new Date("2027-02-25T12:00:00Z"))).toBeNull();
  });

  it("returns the first matching active exception when ranges overlap", () => {
    const overlapping = [
      { ...exceptions[0]!, id: 20, name: "First" },
      { ...exceptions[0]!, id: 21, name: "Second" }
    ];
    expect(findExceptionWindow(overlapping, new Date("2027-02-25T12:00:00Z"))?.id).toBe(20);
  });
});

describe("window ranges", () => {
  const standard: WindowRangeRow = {
    id: 10,
    window_id: 1,
    school_year: "2026-2027",
    name: "Standard",
    calendar_types: "Traditional,Modified,Early College,Year Round,Track 1,Track 2,Track 3,Leadership",
    opens_at: new Date("2027-01-04T08:00:00Z"),
    closes_at: new Date("2027-01-22T23:59:59Z"),
    is_active: true
  };
  const track4: WindowRangeRow = {
    id: 11,
    window_id: 1,
    school_year: "2026-2027",
    name: "Track 4",
    calendar_types: "Track 4",
    opens_at: new Date("2027-01-25T08:00:00Z"),
    closes_at: new Date("2027-02-12T23:59:59Z"),
    is_active: true
  };

  it("matches an exact calendar type", () => {
    expect(findWindowRange([standard, track4], "Track 4")?.id).toBe(11);
    expect(findWindowRange([standard, track4], "Traditional")?.id).toBe(10);
  });

  it("falls back to the Standard range for an unknown non-Track-4 calendar", () => {
    expect(findWindowRange([standard, track4], "Some New Calendar")?.id).toBe(10);
  });

  it("returns null for Track 4 when no Track 4 range exists", () => {
    expect(findWindowRange([standard], "Track 4")).toBeNull();
  });

  it("ignores inactive ranges", () => {
    expect(findWindowRange([{ ...track4, is_active: false }], "Track 4")).toBeNull();
  });

  it("evaluates within/outside against the matching range", () => {
    expect(evaluateWindowRange([standard, track4], "Traditional", new Date("2027-01-10T12:00:00Z")).status).toBe("within");
    expect(evaluateWindowRange([standard, track4], "Traditional", new Date("2027-01-30T12:00:00Z")).status).toBe("outside");
    expect(evaluateWindowRange([standard, track4], "Track 4", new Date("2027-01-30T12:00:00Z")).status).toBe("within");
    expect(evaluateWindowRange([standard, track4], "Track 4", new Date("2027-01-10T12:00:00Z")).status).toBe("outside");
  });

  it("returns the matched range on within", () => {
    expect(evaluateWindowRange([standard, track4], "Track 4", new Date("2027-01-30T12:00:00Z")).range?.id).toBe(11);
  });

  it("derives the year lifecycle from the ranges", () => {
    expect(windowRangeStatus([standard, track4], new Date("2026-12-13T00:00:00Z"))).toBe("upcoming");
    expect(windowRangeStatus([standard, track4], new Date("2027-01-10T12:00:00Z"))).toBe("open");
    expect(windowRangeStatus([standard, track4], new Date("2027-02-01T12:00:00Z"))).toBe("open");
    expect(windowRangeStatus([standard, track4], new Date("2027-03-01T00:00:00Z"))).toBe("closed");
    expect(windowRangeStatus([], new Date("2027-01-10T12:00:00Z"))).toBe("closed");
  });
});

describe("springLabel", () => {
  it("uses the spring of the ending year", () => {
    expect(springLabel("2026-2027")).toBe("Spring 2027");
    expect(springLabel("2027-2028")).toBe("Spring 2028");
  });
});

describe("schoolYearForDate", () => {
  it("maps January–July to the Spring of that calendar year", () => {
    expect(schoolYearForDate(new Date("2027-01-15T12:00:00Z"))).toBe("2026-2027");
    expect(schoolYearForDate(new Date("2027-07-31T12:00:00Z"))).toBe("2026-2027");
  });

  it("maps August–December to the next Spring", () => {
    expect(schoolYearForDate(new Date("2026-08-01T12:00:00Z"))).toBe("2026-2027");
    expect(schoolYearForDate(new Date("2026-12-15T12:00:00Z"))).toBe("2026-2027");
    expect(schoolYearForDate(new Date("2027-12-15T12:00:00Z"))).toBe("2027-2028");
  });
});