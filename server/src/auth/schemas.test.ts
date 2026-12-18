import { describe, expect, it } from "vitest";
import { createUserSchema, passwordSchema, registerSchema } from "./schemas.js";

describe("passwordSchema", () => {
  it("accepts a strong password", () => {
    expect(passwordSchema.safeParse("StrongPass!2027").success).toBe(true);
  });

  it("accepts an 8-character password meeting the character rules", () => {
    expect(passwordSchema.safeParse("Abcd123!").success).toBe(true);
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

describe("createUserSchema", () => {
  const base = {
    firstName: "Jamie",
    lastName: "Ellis",
    email: "jamie.ellis@wcpss.net",
    password: "StrongPass!2027"
  };

  it("accepts school staff with a school", () => {
    const result = createUserSchema.safeParse({ ...base, role: "school_staff", schoolId: "5" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.schoolId).toBe(5);
  });

  it("accepts SSA staff without a school", () => {
    expect(createUserSchema.safeParse({ ...base, role: "ssa_staff" }).success).toBe(true);
  });

  it("rejects school staff without a school", () => {
    expect(createUserSchema.safeParse({ ...base, role: "school_staff", schoolId: null }).success).toBe(false);
  });

  it("rejects SSA staff with a school", () => {
    expect(createUserSchema.safeParse({ ...base, role: "ssa_admin", schoolId: 5 }).success).toBe(false);
  });
});
