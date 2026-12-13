import { describe, expect, it } from "vitest";
import { passwordSchema, registerSchema } from "./schemas.js";

describe("passwordSchema", () => {
  it("accepts a strong password", () => {
    expect(passwordSchema.safeParse("StrongPass!2027").success).toBe(true);
  });

  it.each([
    ["too short", "Short!1"],
    ["no letter", "12345678901!"],
    ["no number", "OnlyLetters!!"],
    ["no symbol", "LettersAndNumbers1"]
  ])("rejects %s", (_label, value) => {
    expect(passwordSchema.safeParse(value).success).toBe(false);
  });
});

describe("registerSchema", () => {
  it("lower-cases the email and coerces the school id", () => {
    const parsed = registerSchema.parse({
      firstName: " Jamie ",
      lastName: "Ellis",
      email: "  Jamie.Ellis@WCPSS.net ",
      schoolId: "5",
      password: "StrongPass!2027"
    });
    expect(parsed.email).toBe("jamie.ellis@wcpss.net");
    expect(parsed.schoolId).toBe(5);
    expect(parsed.firstName).toBe("Jamie");
  });

  it("requires a school", () => {
    const result = registerSchema.safeParse({
      firstName: "A",
      lastName: "B",
      email: "a@b.net",
      password: "StrongPass!2027"
    });
    expect(result.success).toBe(false);
  });
});
