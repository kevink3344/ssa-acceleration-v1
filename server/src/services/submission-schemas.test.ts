import { describe, expect, it } from "vitest";
import { schoolStaffUpdateSchema } from "./submission-schemas.js";

describe("schoolStaffUpdateSchema score fields", () => {
  it("accepts a numeric percent and a note", () => {
    const parsed = schoolStaffUpdateSchema.safeParse({
      rowVersion: "v1",
      score: 92.5,
      scoreNote: "Level 2 on writing"
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.score).toBe(92.5);
      expect(parsed.data.scoreNote).toBe("Level 2 on writing");
    }
  });

  it("coerces a numeric string and trims the note", () => {
    const parsed = schoolStaffUpdateSchema.safeParse({
      rowVersion: "v1",
      score: "85",
      scoreNote: "  Level 1-2  "
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.score).toBe(85);
      expect(parsed.data.scoreNote).toBe("Level 1-2");
    }
  });

  it("rejects a score outside 0–100", () => {
    expect(schoolStaffUpdateSchema.safeParse({ rowVersion: "v1", score: 101 }).success).toBe(false);
    expect(schoolStaffUpdateSchema.safeParse({ rowVersion: "v1", score: -1 }).success).toBe(false);
  });

  it("rejects free text in the numeric score", () => {
    expect(
      schoolStaffUpdateSchema.safeParse({ rowVersion: "v1", score: "92.5% Level 2 on writing" }).success
    ).toBe(false);
  });

  it("allows a note-only update", () => {
    const parsed = schoolStaffUpdateSchema.safeParse({ rowVersion: "v1", scoreNote: "Level 2" });
    expect(parsed.success).toBe(true);
  });
});
