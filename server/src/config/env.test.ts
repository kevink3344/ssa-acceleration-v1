import { describe, expect, it } from "vitest";
import { parseEnv } from "../config/env.js";

describe("parseEnv", () => {
  it("applies defaults when optional values are absent", () => {
    const env = parseEnv({} as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(4000);
    expect(env.SQL_DATABASE).toBe("school-ssa-data");
    expect(env.SQL_ENCRYPT).toBe(true);
    expect(env.SQL_TRUST_SERVER_CERTIFICATE).toBe(false);
    expect(env.STUDENT_ID_TIMEOUT_MS).toBe(10000);
  });

  it("coerces numeric strings and boolean flags", () => {
    const env = parseEnv({
      PORT: "4100",
      SQL_ENCRYPT: "false",
      SQL_TRUST_SERVER_CERTIFICATE: "1"
    } as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(4100);
    expect(env.SQL_ENCRYPT).toBe(false);
    expect(env.SQL_TRUST_SERVER_CERTIFICATE).toBe(true);
  });

  it("reports every invalid key at once", () => {
    expect(() =>
      parseEnv({ PORT: "not-a-port", LOG_LEVEL: "verbose" } as NodeJS.ProcessEnv)
    ).toThrow(/PORT[\s\S]*LOG_LEVEL/);
  });

  it("keeps the hyphenated database name intact", () => {
    const env = parseEnv({ SQL_DATABASE: "school-ssa-data" } as NodeJS.ProcessEnv);
    expect(env.SQL_DATABASE).toBe("school-ssa-data");
  });
});
