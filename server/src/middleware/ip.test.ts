import { describe, expect, it } from "vitest";
import { normalizeIp } from "./auth.js";

describe("normalizeIp", () => {
  it("unwraps IPv4-mapped IPv6 loopback", () => {
    expect(normalizeIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeIp("::FFFF:127.0.0.1")).toBe("127.0.0.1");
  });

  it("unwraps other IPv4-mapped addresses", () => {
    expect(normalizeIp("::ffff:76.204.59.118")).toBe("76.204.59.118");
  });

  it("strips a forwarded port from IPv4 and bracketed IPv6", () => {
    expect(normalizeIp("76.204.59.118:55713")).toBe("76.204.59.118");
    expect(normalizeIp("[2001:db8::1]:1234")).toBe("2001:db8::1");
  });

  it("leaves plain IPv4 and IPv6 untouched", () => {
    expect(normalizeIp("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeIp("::1")).toBe("::1");
    expect(normalizeIp("2001:db8::1")).toBe("2001:db8::1");
  });

  it("returns null for empty input", () => {
    expect(normalizeIp(null)).toBeNull();
    expect(normalizeIp(undefined)).toBeNull();
    expect(normalizeIp("")).toBeNull();
  });
});
