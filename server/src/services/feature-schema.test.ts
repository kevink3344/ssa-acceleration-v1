import { describe, expect, it } from "vitest";
import {
  featureRecordKey,
  parseFeatureData,
  parseFeatureDefinition,
  validateFeatureData,
  validateFeatureDefinition,
  type FeatureDefinition
} from "./feature-schema.js";

const definition: FeatureDefinition = {
  uniqueBy: ["recordKey"],
  maxPerOwner: 8,
  fields: [
    { key: "recordKey", type: "string", required: true, max: 2000 },
    { key: "total", type: "integer", required: true, min: 0 },
    { key: "cadence", type: "enum", values: ["daily", "weekly"], default: "daily" },
    { key: "at", type: "integer", required: true, min: 0 },
    { key: "note", type: "string", nullable: true }
  ]
};

describe("validateFeatureDefinition", () => {
  it("accepts a valid descriptor", () => {
    expect(validateFeatureDefinition(definition)).toEqual([]);
  });

  it("rejects an empty field list and unknown uniqueBy fields", () => {
    expect(validateFeatureDefinition({ fields: [] }).length).toBeGreaterThan(0);
    expect(validateFeatureDefinition({ fields: [{ key: "a", type: "string" }], uniqueBy: ["missing"] }).length).toBe(1);
  });
});

describe("validateFeatureData", () => {
  it("accepts a valid payload and applies defaults", () => {
    const result = validateFeatureData(definition, { recordKey: "r1", total: 3, at: 1 });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ recordKey: "r1", total: 3, cadence: "daily", at: 1 });
  });

  it("strips unknown keys", () => {
    const result = validateFeatureData(definition, { recordKey: "r1", total: 3, at: 1, extra: "x" });
    expect(result.ok).toBe(true);
    expect(result.data["extra"]).toBeUndefined();
  });

  it("lists every problem on failure", () => {
    const result = validateFeatureData(definition, { total: -1, cadence: "hourly" });
    expect(result.ok).toBe(false);
    const paths = result.issues.map((i) => i.path);
    expect(paths).toContain("recordKey");
    expect(paths).toContain("total");
    expect(paths).toContain("cadence");
    expect(paths).toContain("at");
  });

  it("allows a nullable field to be null", () => {
    const result = validateFeatureData(definition, { recordKey: "r1", total: 3, at: 1, note: null });
    expect(result.ok).toBe(true);
    expect(result.data["note"]).toBeNull();
  });
});

describe("featureRecordKey", () => {
  it("joins uniqueBy fields with a control character", () => {
    expect(featureRecordKey(definition, { recordKey: "a", total: 1, at: 1 })).toBe("a");
    const multi: FeatureDefinition = { fields: [], uniqueBy: ["a", "b"] };
    expect(featureRecordKey(multi, { a: "x", b: "y" })).toBe("x\u001fy");
  });

  it("returns null when a uniqueBy field is missing", () => {
    expect(featureRecordKey(definition, { total: 1, at: 1 })).toBeNull();
  });
});

describe("corrupt data degrades", () => {
  it("parses a corrupt descriptor to an empty field list", () => {
    expect(parseFeatureDefinition("not an object")).toEqual({ fields: [] });
  });

  it("parses a corrupt payload to an empty object", () => {
    expect(parseFeatureData("{not json")).toEqual({});
  });
});
