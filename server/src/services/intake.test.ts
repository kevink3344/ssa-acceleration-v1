import { describe, expect, it } from "vitest";
import { similarity } from "../services/school-match.js";
import { normalizeSchoolName } from "../db/schools-normalize.js";
import { calendarGroup, evaluateWindow } from "../services/windows.js";
import { answersToInput } from "../services/submission-schemas.js";

const window = {
  standard_opens: new Date("2027-01-04T08:00:00Z"),
  standard_closes: new Date("2027-01-22T23:59:59Z"),
  track4_opens: new Date("2027-01-25T08:00:00Z"),
  track4_closes: new Date("2027-02-12T23:59:59Z")
};

describe("school similarity", () => {
  it("scores identical names as 1", () => {
    expect(similarity("apex elementary", "apex elementary")).toBe(1);
  });

  it("scores the form's short names above the review threshold", () => {
    // The Google Form uses "Apex Elementary"; the app has "Apex Elementary School".
    const score = similarity(
      normalizeSchoolName("Apex Elementary"),
      normalizeSchoolName("Apex Elementary School")
    );
    expect(score).toBe(1);
  });

  it("keeps different schools apart", () => {
    const score = similarity(
      normalizeSchoolName("Apex Elementary"),
      normalizeSchoolName("Apex Middle School")
    );
    expect(score).toBeLessThan(0.75);
  });

  it("scores a missing word below an exact match but above zero", () => {
    const score = similarity(
      normalizeSchoolName("Broughton High"),
      normalizeSchoolName("Needham B. Broughton High School")
    );
    expect(score).toBeGreaterThanOrEqual(0.5);
    expect(score).toBeLessThan(1);
  });
});

describe("calendar group and window", () => {
  it("treats Track 4 as its own group", () => {
    expect(calendarGroup("Track 4")).toBe("track4");
    expect(calendarGroup("Track 3")).toBe("standard");
    expect(calendarGroup("Traditional")).toBe("standard");
  });

  it("uses the standard window for non-Track-4 calendars", () => {
    expect(evaluateWindow(window, "Traditional", new Date("2027-01-10T12:00:00Z"))).toBe("within");
    expect(evaluateWindow(window, "Traditional", new Date("2027-01-30T12:00:00Z"))).toBe("outside");
  });

  it("uses the Track 4 window for Track 4", () => {
    expect(evaluateWindow(window, "Track 4", new Date("2027-01-30T12:00:00Z"))).toBe("within");
    expect(evaluateWindow(window, "Track 4", new Date("2027-01-10T12:00:00Z"))).toBe("outside");
  });

  it("counts the closing instant as inside", () => {
    expect(evaluateWindow(window, "Traditional", new Date("2027-01-22T23:59:59Z"))).toBe("within");
  });
});

describe("answersToInput", () => {
  it("maps flat field names and normalizes the request area", () => {
    const input = answersToInput({
      form_key: "ssa-standard-2027",
      answers: [
        { label: "email", value: "parent@example.com" },
        { label: "school_name", value: "Apex Elementary" },
        { label: "calendar_type", value: "Traditional" },
        { label: "student_first_name", value: "Amara" },
        { label: "student_last_name", value: "Okafor" },
        { label: "student_id", value: "4196783473" },
        { label: "request_area", value: "English Language Arts (ELA)" }
      ]
    });
    expect(input.requestArea).toBe("ELA");
    expect(input.schoolName).toBe("Apex Elementary");
    expect(input.unmapped).toEqual([]);
  });

  it("keeps the first answer when a branched question appears twice", () => {
    const input = answersToInput({
      form_key: "ssa-standard-2027",
      answers: [
        { label: "school_name", value: "Apex Elementary" },
        { label: "school_name", value: "Apex Middle" }
      ]
    });
    expect(input.schoolName).toBe("Apex Elementary");
  });

  it("reports labels it does not know", () => {
    const input = answersToInput({
      form_key: "ssa-standard-2027",
      answers: [{ label: "Favorite color", value: "blue" }]
    });
    expect(input.unmapped).toEqual(["Favorite color"]);
  });

  it("accepts checkbox arrays by joining them", () => {
    const input = answersToInput({
      form_key: "ssa-standard-2027",
      answers: [{ label: "request_area", value: ["Math"] }]
    });
    expect(input.requestArea).toBe("Math");
  });
});
