import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, generateToken, hashToken, secretsMatch } from "./crypto.js";
import { env } from "../config/env.js";

// Deterministic test keys so the crypto tests run in CI without a .env file.
// env is a snapshot taken at import time, so set the test keys on it directly.
env.SECRETS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
env.JWT_SECRET ||= "test-secret-".padEnd(64, "x");

describe("token helpers", () => {
  it("generates unique raw tokens and stores only a hash", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a.raw).not.toBe(b.raw);
    expect(a.hash).toHaveLength(64);
    expect(a.hash).toBe(hashToken(a.raw));
    expect(a.hash).not.toContain(a.raw);
  });
});

describe("secretsMatch", () => {
  it("compares in constant time and fails closed on empty input", () => {
    expect(secretsMatch("abc123", "abc123")).toBe(true);
    expect(secretsMatch("abc123", "abc124")).toBe(false);
    expect(secretsMatch("abc123", "abc12")).toBe(false);
    expect(secretsMatch("", "")).toBe(false);
    expect(secretsMatch("abc123", undefined)).toBe(false);
  });
});

describe("encryptSecret", () => {
  it("round-trips a value", () => {
    const encrypted = encryptSecret("Bearer super-secret");
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(encrypted).not.toContain("super-secret");
    expect(decryptSecret(encrypted)).toBe("Bearer super-secret");
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret("value");
    const parts = encrypted.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.${Buffer.from("other").toString("base64")}`;
    expect(() => decryptSecret(tampered)).toThrow();
  });
});
