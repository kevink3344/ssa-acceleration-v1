import { describe, expect, it } from "vitest";
import { normalizeSchoolName, schoolTokens } from "./schools-normalize.js";

describe("normalizeSchoolName", () => {
  it("treats a trailing 'School' as optional", () => {
    expect(normalizeSchoolName("Broughton High School")).toBe(normalizeSchoolName("Broughton High"));
  });

  it("expands abbreviations", () => {
    expect(normalizeSchoolName("Broughton HS")).toBe("broughton high");
    expect(normalizeSchoolName("Apex ES")).toBe("apex elementary");
    expect(normalizeSchoolName("Wake Forest MS")).toBe("wake forest middle");
  });

  it("is case and punctuation insensitive", () => {
    expect(normalizeSchoolName("  APEX  ELEMENTARY SCHOOL. ")).toBe("apex elementary");
    expect(normalizeSchoolName("Needham B. Broughton High School")).toBe("needham b broughton high");
  });

  it("strips accents", () => {
    expect(normalizeSchoolName("Café Elementary")).toBe("cafe elementary");
  });

  it("does not collapse distinct schools together", () => {
    expect(normalizeSchoolName("Apex Elementary School")).not.toBe(
      normalizeSchoolName("Apex Middle School")
    );
  });
});

describe("schoolTokens", () => {
  it("drops school-type words", () => {
    expect(schoolTokens(normalizeSchoolName("Apex Friendship High School"))).toEqual([
      "apex",
      "friendship"
    ]);
  });
});
