import { describe, expect, it } from "vitest";
import {
  flagReasonChanged,
  isMissingColumnError,
  isReviewed,
  needsReview,
  sameFlagState
} from "./submission-review.js";

describe("reviewed acknowledgment helpers", () => {
  it("treats a missing or null reviewed_at as not reviewed", () => {
    expect(isReviewed({})).toBe(false);
    expect(isReviewed({ reviewed_at: null })).toBe(false);
    expect(isReviewed({ reviewed_at: new Date("2026-12-17T12:00:00Z") })).toBe(true);
  });

  it("counts a flagged row as needing review only until it is acknowledged", () => {
    expect(needsReview({ window_status: "outside", school_id: 7 })).toBe(true);
    expect(needsReview({ window_status: "within", school_id: null })).toBe(true);
    expect(needsReview({ window_status: "outside", school_id: 7, reviewed_at: new Date() })).toBe(false);
    expect(needsReview({ window_status: "within", school_id: 7 })).toBe(false);
  });

  it("detects a changed flag reason (window, school match, or duplicate)", () => {
    const base = { windowStatus: "outside", schoolId: 7, isDuplicate: false };
    expect(flagReasonChanged(base, { ...base })).toBe(false);
    expect(flagReasonChanged(base, { ...base, windowStatus: "within" })).toBe(true);
    expect(flagReasonChanged(base, { ...base, schoolId: 8 })).toBe(true);
    expect(flagReasonChanged(base, { ...base, isDuplicate: true })).toBe(true);
    expect(sameFlagState(base, { ...base })).toBe(true);
  });

  it("recognises SQL Server's missing-column error", () => {
    expect(isMissingColumnError({ number: 207 })).toBe(true);
    expect(isMissingColumnError({ number: 208 })).toBe(false);
    expect(isMissingColumnError(new Error("boom"))).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });
});
