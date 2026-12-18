import { z } from "zod";

export const roleSchema = z.enum(["ssa_admin", "ssa_staff", "school_staff"]);
export type Role = z.infer<typeof roleSchema>;

export const userStatusSchema = z.enum([
  "pending_email",
  "pending_approval",
  "active",
  "rejected",
  "disabled"
]);
export type UserStatus = z.infer<typeof userStatusSchema>;

/** What the API returns for a user. Never includes the password hash. */
export const publicUserSchema = z.object({
  id: z.number(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role: roleSchema,
  schoolId: z.number().nullable(),
  schoolName: z.string().nullable(),
  status: userStatusSchema,
  emailVerifiedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  createdAt: z.string()
});
export type PublicUser = z.infer<typeof publicUserSchema>;

// 8+ characters with at least one letter, one number, and one symbol.
export const passwordSchema = z
  .string()
  .min(8, "Use at least 8 characters")
  .max(200, "Password is too long")
  .regex(/[A-Za-z]/, "Include at least one letter")
  .regex(/[0-9]/, "Include at least one number")
  .regex(/[^A-Za-z0-9]/, "Include at least one symbol");

export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address").max(256);

export const registerSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  email: emailSchema,
  schoolId: z.coerce.number().int().positive("Choose your school"),
  password: passwordSchema
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password").max(200),
  rememberMe: z.boolean().optional()
});

export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema
});

/** Signed-in user changing their own password. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password").max(200),
  newPassword: passwordSchema
});

/** SSA staff setting a new password for another account. */
export const resetUserPasswordSchema = z.object({
  password: passwordSchema
});

export const approveSchema = z.object({
  role: roleSchema.optional(),
  schoolId: z.coerce.number().int().positive().nullable().optional()
});

export const rejectSchema = z.object({ reason: z.string().trim().max(500).optional() });

/**
 * Admin-created account. Unlike self-registration the admin chooses the role
 * and school, and the account is active immediately (email is already
 * confirmed — no verification link is needed).
 */
export const createUserSchema = z
  .object({
    firstName: z.string().trim().min(1, "First name is required").max(100),
    lastName: z.string().trim().min(1, "Last name is required").max(100),
    email: emailSchema,
    role: roleSchema,
    schoolId: z.coerce.number().int().positive().nullable().optional(),
    password: passwordSchema
  })
  .superRefine((v, ctx) => {
    if (v.role === "school_staff" && !v.schoolId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["schoolId"], message: "School staff must be linked to a school." });
    }
    if (v.role !== "school_staff" && v.schoolId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["schoolId"], message: "SSA staff are not linked to a single school." });
    }
  });

export const updateUserSchema = z
  .object({
    role: roleSchema.optional(),
    schoolId: z.coerce.number().int().positive().nullable().optional(),
    status: z.enum(["active", "disabled"]).optional(),
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().min(1).max(100).optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
