import { describe, expect, it } from "vitest";
import { schoolYearForDate, springLabel, windowStatus } from "../services/windows.js";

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