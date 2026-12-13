import { describe, expect, it } from "vitest";
import { signAccessToken, verifyAccessToken } from "./crypto.js";
import { env } from "../config/env.js";

// env is a snapshot taken at import time, so set the test key on it directly.
env.JWT_SECRET ||= "test-secret-".padEnd(64, "x");

describe("access tokens", () => {
  const claims = { sub: "42", role: "school_staff", schoolId: 5, email: "a@b.net" };

  it("round-trip the claims", () => {
    const token = signAccessToken(claims);
    expect(verifyAccessToken(token)).toMatchObject(claims);
  });

  it("reject a tampered token", () => {
    const token = signAccessToken(claims);
    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifyAccessToken(tampered)).toBeNull();
  });

  it("reject a token signed with another secret", () => {
    // A structurally valid JWT with a different signature.
    const other = signAccessToken(claims).split(".").slice(0, 2).join(".") + ".invalidsignature";
    expect(verifyAccessToken(other)).toBeNull();
  });
});
