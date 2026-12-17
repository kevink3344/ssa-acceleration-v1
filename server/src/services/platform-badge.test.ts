import { describe, expect, it } from "vitest";
import { matchPlatformBadge, parsePlatformBadgeRules, type PlatformBadgeRule } from "./platform-badge.js";

const rules: PlatformBadgeRule[] = [
  { title: "sandbox", urlContains: ["dev", "test"] },
  { title: "staging", urlContains: ["staging", "qa"] }
];

describe("parsePlatformBadgeRules", () => {
  it("parses a valid rules array", () => {
    expect(parsePlatformBadgeRules(JSON.stringify(rules))).toEqual(rules);
  });

  it("drops malformed entries and a corrupt value", () => {
    expect(parsePlatformBadgeRules("not json")).toEqual([]);
    expect(parsePlatformBadgeRules(JSON.stringify([{ title: "x" }, { title: "", urlContains: ["a"] }, null]))).toEqual(
      []
    );
  });

  it("trims title and needles", () => {
    expect(parsePlatformBadgeRules(JSON.stringify([{ title: " sandbox ", urlContains: [" dev ", ""] }]))).toEqual([
      { title: "sandbox", urlContains: ["dev"] }
    ]);
  });
});

describe("matchPlatformBadge", () => {
  it("matches the first rule whose substring appears in the URL", () => {
    expect(matchPlatformBadge(rules, "https://ssa-dev.azurewebsites.net/submissions")).toEqual({ title: "sandbox" });
    expect(matchPlatformBadge(rules, "https://ssa-qa.azurewebsites.net/")).toEqual({ title: "staging" });
  });

  it("is case-insensitive", () => {
    expect(matchPlatformBadge(rules, "https://SSA-TEST.example.com")).toEqual({ title: "sandbox" });
  });

  it("returns null when nothing matches (production)", () => {
    expect(matchPlatformBadge(rules, "https://ssa.wcpss.net/")).toBeNull();
  });

  it("returns null when there are no rules", () => {
    expect(matchPlatformBadge([], "https://ssa-dev.azurewebsites.net/")).toBeNull();
  });
});
