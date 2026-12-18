import type { Request } from "express";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { audit } from "../auth/audit.js";
import { notifyAdmins } from "../services/notifications.js";
import { hashPassword, hashToken, signAccessToken, verifyPassword } from "../auth/crypto.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema
} from "../auth/schemas.js";
import {
  approveUser,
  changePasswordHash,
  createUser,
  findUserByEmailNormalized,
  findUserById,
  markEmailVerified,
  recordLoginFailure,
  recordLoginSuccess,
  setPasswordHash,
  toPublicUser
} from "../auth/users-repo.js";
import { getAutoApproveSetting } from "../services/auto-approve.js";
import {
  consumeToken,
  issueRefreshToken,
  issueToken,
  revokeAllRefreshTokens,
  revokeRefreshToken,
  rotateRefreshToken
} from "../auth/tokens-repo.js";
import { query } from "../db/pool.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { clientIp, requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { validateBody } from "../middleware/validate.js";
export const authRouter: Router = Router();

const REFRESH_COOKIE = "ssa_refresh";

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/auth",
    maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000
  };
}

/**
 * "Remember me" keeps the refresh cookie for the full refresh lifetime.
 * Without it the cookie is a session cookie, so closing the browser signs the
 * user out (the server-side token still expires on its own schedule).
 */
function refreshCookieOptionsFor(rememberMe: boolean | undefined) {
  const options = refreshCookieOptions();
  return rememberMe ? options : { ...options, maxAge: undefined };
}

function readCookie(req: Request, name: string): string | null {
  const header = req.header("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function issueSession(
  user: {
    id: number;
    email: string;
    role: string;
    school_id: number | null;
  },
  actAs?: { id: number; email: string; role: string; schoolId: number | null }
): string {
  return signAccessToken({
    sub: String(user.id),
    role: user.role,
    schoolId: user.school_id,
    email: user.email,
    ...(actAs ? { actAs } : {})
  });
}

/**
 * Rate-limit key: the client IP without a port. Azure App Service forwards
 * X-Forwarded-For as "ip:port" (e.g. 76.204.59.118:55713), which
 * express-rate-limit rejects as an invalid IP unless it is normalised.
 */
function clientKey(req: Request): string {
  const raw = req.ip ?? "";
  const withoutPort = raw.startsWith("[")
    ? raw.replace(/^\[([^\]]+)\]:\d+$/, "$1")
    : raw.replace(/:\d+$/, "");
  return ipKeyGenerator(withoutPort || raw);
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Try again in 15 minutes." } }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { error: { code: "RATE_LIMITED", message: "Too many registration attempts. Try again later." } }
});

// ---------------------------------------------------------------------------
// POST /api/auth/register — school staff self-registration
// ---------------------------------------------------------------------------
authRouter.post("/register", registerLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const body = req.body as ReturnType<typeof registerSchema.parse>;

    const school = await query<{ id: number; name: string; is_active: boolean }>(
      "SELECT id, name, is_active FROM dbo.schools WHERE id = @id",
      { id: body.schoolId }
    );
    const schoolRow = school.recordset[0];
    if (!schoolRow || !schoolRow.is_active) {
      throw new HttpError(422, "INVALID_SCHOOL", "Choose a school from the list.", {
        schoolId: "Choose a school from the list."
      });
    }

    const existing = await findUserByEmailNormalized(body.email);
    if (existing) {
      throw new HttpError(409, "EMAIL_IN_USE", "An account with that email already exists.", {
        email: "An account with that email already exists."
      });
    }

    const passwordHash = await hashPassword(body.password);
    const userId = await createUser({
      email: body.email,
      emailNormalized: body.email,
      passwordHash,
      firstName: body.firstName,
      lastName: body.lastName,
      role: "school_staff",
      schoolId: schoolRow.id,
      status: "pending_email"
    });

    const verification = await issueToken("email_verification_tokens", userId, 48 * 60);
    const verifyUrl = `${env.API_BASE_URL}/api/auth/verify-email?token=${encodeURIComponent(verification.raw)}`;

    await audit(
      {
        actorUserId: userId,
        actorLabel: body.email,
        action: "user.registered",
        entityType: "user",
        entityId: userId,
        after: { email: body.email, schoolId: schoolRow.id, school: schoolRow.name },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for registration")
    );

    await notifyAdmins({
      type: "approval_pending",
      title: "Account awaiting approval",
      body: `${body.firstName} ${body.lastName} (${schoolRow.name}) registered and needs approval.`,
      linkPath: "/approvals"
    });

    res.status(201).json({
      message:
        "Account created. Confirm your email address, then an SSA administrator will approve your access.",
      // No email is sent in v1: the verification link is returned so the
      // requester (or an administrator) can complete verification.
      verificationUrl: verifyUrl
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/verify-email
// ---------------------------------------------------------------------------
authRouter.post("/verify-email", validateBody(verifyEmailSchema), async (req, res, next) => {
  try {
    const { token } = req.body as { token: string };
    const userId = await consumeToken("email_verification_tokens", token);
    if (!userId) {
      throw new HttpError(400, "INVALID_TOKEN", "That verification link is invalid or has expired.");
    }
    await markEmailVerified(userId);
    const user = await findUserById(userId);
    const autoApproved = user ? await maybeAutoApprove(user, req) : false;
    await audit(
      {
        actorUserId: userId,
        actorLabel: user?.email ?? String(userId),
        action: "user.email_verified",
        entityType: "user",
        entityId: userId,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for email verification")
    );
    res.json({
      message: autoApproved
        ? "Email confirmed. Your account is active — you can sign in now."
        : "Email confirmed. An SSA administrator will review your access request.",
      autoApproved
    });
  } catch (err) {
    next(err);
  }
});

// GET so the link in the verification message works from a browser.
authRouter.get("/verify-email", async (req, res) => {
  const token = typeof req.query["token"] === "string" ? req.query["token"] : "";
  if (!token) {
    res.status(400).json({ error: { code: "INVALID_TOKEN", message: "Missing verification token." } });
    return;
  }
  const userId = await consumeToken("email_verification_tokens", token);
  if (!userId) {
    res.status(400).json({ error: { code: "INVALID_TOKEN", message: "That verification link is invalid or has expired." } });
    return;
  }
  await markEmailVerified(userId);
  const user = await findUserById(userId);
  const autoApproved = user ? await maybeAutoApprove(user, req) : false;
  res
    .type("html")
    .send(
      `<!doctype html><html><head><meta charset="utf-8"><title>Email confirmed</title></head>
       <body style="font-family:system-ui,sans-serif;padding:40px">
         <h1 style="color:#165788">Email confirmed</h1>
         <p>${
           autoApproved
             ? "Your email address is confirmed and your account is active. You can sign in now."
             : "Your email address is confirmed. An SSA administrator will review your access request."
         }</p>
         <p><a href="${env.CLIENT_ORIGIN.split(",")[0]}/sign-in">Return to sign in</a></p>
       </body></html>`
    );
});

/**
 * When auto-approve is on (and its optional end time has not passed), a newly
 * verified school-staff account becomes active immediately. approved_by_user_id
 * stays NULL to record that the system approved it. Existing pending accounts
 * are never retroactively approved.
 */
async function maybeAutoApprove(
  user: { id: number; email: string; role: string; school_id: number | null; status: string },
  req: Request
): Promise<boolean> {
  if (user.role !== "school_staff" || user.status !== "pending_approval") return false;
  const setting = await getAutoApproveSetting();
  if (!setting.active) return false;
  await approveUser(user.id, null, "school_staff", user.school_id);
  await audit(
    {
      actorUserId: null,
      actorLabel: "system",
      action: "user.auto_approved",
      entityType: "user",
      entityId: user.id,
      after: { email: user.email, role: "school_staff", schoolId: user.school_id, autoApproveUntil: setting.until },
      ip: clientIp(req)
    },
    (err) => logger.error({ err }, "Audit write failed for auto-approval")
  );
  return true;
}

// ---------------------------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------------------------
authRouter.post("/login", loginLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password, rememberMe } = req.body as { email: string; password: string; rememberMe?: boolean };
    const user = await findUserByEmailNormalized(email);

    // Same response for unknown email and wrong password.
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      if (user) await recordLoginFailure(user.id);
      throw new HttpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    }

    if (user.locked_until && user.locked_until.getTime() > Date.now()) {
      throw new HttpError(429, "ACCOUNT_LOCKED", "Too many failed attempts. Try again in a few minutes.");
    }

    if (user.status === "pending_email") {
      throw new HttpError(403, "EMAIL_NOT_VERIFIED", "Confirm your email address before signing in.");
    }
    if (user.status === "pending_approval") {
      throw new HttpError(403, "PENDING_APPROVAL", "Your account is awaiting administrator approval.");
    }
    if (user.status === "rejected") {
      throw new HttpError(403, "ACCOUNT_REJECTED", "Your access request was not approved.");
    }
    if (user.status === "disabled") {
      throw new HttpError(403, "ACCOUNT_DISABLED", "This account has been disabled.");
    }

    await recordLoginSuccess(user.id);
    const refresh = await issueRefreshToken(user.id);
    res.cookie(REFRESH_COOKIE, refresh, refreshCookieOptionsFor(rememberMe));
    const fresh = await findUserById(user.id);
    await audit(
      {
        actorUserId: user.id,
        actorLabel: user.email,
        action: "user.login",
        entityType: "user",
        entityId: user.id,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for login")
    );
    res.json({ accessToken: issueSession(user), user: toPublicUser(fresh ?? user) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/refresh — rotate the refresh token, mint a new access token
// ---------------------------------------------------------------------------
authRouter.post("/refresh", async (req, res, next) => {
  try {
    const current = readCookie(req, REFRESH_COOKIE);
    if (!current) throw new HttpError(401, "UNAUTHENTICATED", "No session to refresh.");

    const rotated = await rotateRefreshToken(current);
    if (!rotated) {
      res.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
      throw new HttpError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.");
    }
    const user = await findUserById(rotated.userId);
    if (!user || user.status !== "active") {
      await revokeAllRefreshTokens(rotated.userId);
      res.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
      throw new HttpError(403, "ACCOUNT_INACTIVE", "This account is not active.");
    }
    res.cookie(REFRESH_COOKIE, rotated.next, refreshCookieOptions());
    res.json({ accessToken: issueSession(user), user: toPublicUser(user) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/logout
// ---------------------------------------------------------------------------
authRouter.post("/logout", async (req, res) => {
  const current = readCookie(req, REFRESH_COOKIE);
  if (current) await revokeRefreshToken(current).catch(() => undefined);
  res.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// POST /api/auth/view-as — an SSA staff member mints a token that acts as another user
// ---------------------------------------------------------------------------
authRouter.post("/view-as", requireAuth, async (req, res, next) => {
  try {
    const auth = req.auth!;
    if (auth.role !== "ssa_admin" && auth.role !== "ssa_staff") {
      throw new HttpError(403, "FORBIDDEN", "Only SSA staff can view as another user.");
    }
    const body = req.body as { userId?: number };
    const targetId = Number(body.userId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      throw new HttpError(422, "VALIDATION_FAILED", "Choose a user to view as.");
    }
    const actor = await findUserById(auth.userId);
    if (!actor || actor.status !== "active") {
      throw new HttpError(403, "ACCOUNT_INACTIVE", "This account is not active.");
    }
    const target = await findUserById(targetId);
    if (!target) throw new HttpError(404, "NOT_FOUND", "User not found.");
    if (target.status !== "active") {
      throw new HttpError(409, "ACCOUNT_INACTIVE", "Only active accounts can be viewed as.");
    }
    // SSA staff may view as school staff or other SSA staff, but not as an admin.
    if (auth.role === "ssa_staff" && target.role === "ssa_admin") {
      throw new HttpError(403, "FORBIDDEN", "Only an SSA administrator can view as an administrator.");
    }
    const token = issueSession(actor, {
      id: target.id,
      email: target.email,
      role: target.role,
      schoolId: target.school_id
    });
    await audit(
      {
        actorUserId: actor.id,
        actorLabel: actor.email,
        action: "user.view_as_started",
        entityType: "user",
        entityId: target.id,
        after: { email: target.email, role: target.role, schoolId: target.school_id },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for view-as")
    );
    res.json({ accessToken: token, user: toPublicUser(target) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/auth/me
// ---------------------------------------------------------------------------
authRouter.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await findUserById(req.auth!.userId);
    if (!user) throw new HttpError(404, "NOT_FOUND", "Account not found.");
    res.json({ user: toPublicUser(user), actingAs: req.auth!.actingAs });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/forgot-password — always 204, never reveals whether the
// email exists. The reset link is returned only in non-production.
// ---------------------------------------------------------------------------
authRouter.post("/forgot-password", loginLimiter, validateBody(forgotPasswordSchema), async (req, res, next) => {
  try {
    const { email } = req.body as { email: string };
    const user = await findUserByEmailNormalized(email);
    let resetUrl: string | undefined;
    if (user && (user.status === "active" || user.status === "pending_approval")) {
      const reset = await issueToken("password_reset_tokens", user.id, 60);
      resetUrl = `${env.CLIENT_ORIGIN.split(",")[0]}/reset-password?token=${encodeURIComponent(reset.raw)}`;
      await audit(
        {
          actorUserId: user.id,
          actorLabel: user.email,
          action: "user.password_reset_requested",
          entityType: "user",
          entityId: user.id,
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for password reset request")
      );
    }
    const payload: Record<string, unknown> = {
      message: "If an account exists for that email, a reset link has been created."
    };
    if (env.NODE_ENV !== "production" && resetUrl) payload["resetUrl"] = resetUrl;
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/change-password — a signed-in user changes their own password
// ---------------------------------------------------------------------------
authRouter.post(
  "/change-password",
  requireAuth,
  validateBody(changePasswordSchema),
  async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body as {
        currentPassword: string;
        newPassword: string;
      };
      const auth = req.auth!;
      if (auth.actingAs) {
        throw new HttpError(
          403,
          "FORBIDDEN",
          "Stop viewing as another user before changing a password."
        );
      }

      const user = await findUserById(auth.userId);
      if (!user) throw new HttpError(404, "NOT_FOUND", "Account not found.");

      if (!(await verifyPassword(currentPassword, user.password_hash))) {
        throw new HttpError(422, "INVALID_PASSWORD", "Your current password is incorrect.", {
          currentPassword: "Your current password is incorrect."
        });
      }
      if (await verifyPassword(newPassword, user.password_hash)) {
        throw new HttpError(
          422,
          "PASSWORD_UNCHANGED",
          "Choose a password that is different from your current one.",
          { newPassword: "Choose a password that is different from your current one." }
        );
      }

      const refresh = readCookie(req, REFRESH_COOKIE);
      await changePasswordHash(auth.userId, await hashPassword(newPassword), refresh ? hashToken(refresh) : null);

      await audit(
        {
          actorUserId: auth.userId,
          actorLabel: auth.email,
          action: "user.password_changed",
          entityType: "user",
          entityId: auth.userId,
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for password change")
      );

      res.json({ message: "Password updated. Other sessions have been signed out." });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// POST /api/auth/reset-password
// ---------------------------------------------------------------------------
authRouter.post("/reset-password", validateBody(resetPasswordSchema), async (req, res, next) => {
  try {
    const { token, password } = req.body as { token: string; password: string };
    const userId = await consumeToken("password_reset_tokens", token);
    if (!userId) throw new HttpError(400, "INVALID_TOKEN", "That reset link is invalid or has expired.");
    await setPasswordHash(userId, await hashPassword(password));
    await revokeAllRefreshTokens(userId);
    await audit(
      {
        actorUserId: userId,
        actorLabel: String(userId),
        action: "user.password_reset",
        entityType: "user",
        entityId: userId,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for password reset")
    );
    res.json({ message: "Password updated. Sign in with your new password." });
  } catch (err) {
    next(err);
  }
});
