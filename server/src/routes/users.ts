import { Router } from "express";
import { audit } from "../auth/audit.js";
import { hashPassword } from "../auth/crypto.js";
import {
  approveSchema,
  createUserSchema,
  rejectSchema,
  resetUserPasswordSchema,
  updateUserSchema,
  roleSchema,
  userStatusSchema
} from "../auth/schemas.js";
import {
  approveUser,
  createUser,
  findUserByEmailNormalized,
  findUserById,
  listUsers,
  rejectUser,
  setPasswordHash,
  toPublicUser,
  updateUserFields
} from "../auth/users-repo.js";
import { query } from "../db/pool.js";
import { revokeAllRefreshTokens } from "../auth/tokens-repo.js";
import { logger } from "../config/logger.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { pagination, parseIdParam, validateBody } from "../middleware/validate.js";

export const usersRouter: Router = Router();

usersRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/users — approvals queue and staff directory (ssa_admin)
// ---------------------------------------------------------------------------
usersRouter.get("/", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const statusRaw = typeof req.query["status"] === "string" ? req.query["status"] : undefined;
    const roleRaw = typeof req.query["role"] === "string" ? req.query["role"] : undefined;
    const schoolRaw = typeof req.query["schoolId"] === "string" ? Number(req.query["schoolId"]) : undefined;
    const search = typeof req.query["q"] === "string" ? req.query["q"].trim() : undefined;
    const { limit, offset } = pagination(req);

    const status = statusRaw ? userStatusSchema.parse(statusRaw) : undefined;
    const role = roleRaw ? roleSchema.parse(roleRaw) : undefined;

    const { rows, total } = await listUsers({
      status,
      role,
      schoolId: Number.isInteger(schoolRaw) ? schoolRaw : undefined,
      search: search || undefined,
      limit,
      offset
    });
    res.json({ users: rows.map(toPublicUser), total, page: Math.floor(offset / limit) + 1, limit });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/users — admin creates an active account directly (no email step)
// ---------------------------------------------------------------------------
usersRouter.post("/", requireRole("ssa_admin", "ssa_staff"), validateBody(createUserSchema), async (req, res, next) => {
  try {
    const body = req.body as ReturnType<typeof createUserSchema.parse>;

    const existing = await findUserByEmailNormalized(body.email);
    if (existing) {
      throw new HttpError(409, "EMAIL_IN_USE", "An account with that email already exists.", {
        email: "An account with that email already exists."
      });
    }

    let schoolId: number | null = null;
    if (body.role === "school_staff") {
      const requestedSchoolId = body.schoolId;
      if (requestedSchoolId === null || requestedSchoolId === undefined) {
        throw new HttpError(422, "INVALID_SCHOOL", "Choose a school from the list.", {
          schoolId: "Choose a school from the list."
        });
      }
      const school = await query<{ id: number; name: string; is_active: boolean }>(
        "SELECT id, name, is_active FROM dbo.schools WHERE id = @id",
        { id: requestedSchoolId }
      );
      const schoolRow = school.recordset[0];
      if (!schoolRow || !schoolRow.is_active) {
        throw new HttpError(422, "INVALID_SCHOOL", "Choose a school from the list.", {
          schoolId: "Choose a school from the list."
        });
      }
      schoolId = schoolRow.id;
    }

    const passwordHash = await hashPassword(body.password);
    const userId = await createUser({
      email: body.email,
      emailNormalized: body.email,
      passwordHash,
      firstName: body.firstName,
      lastName: body.lastName,
      role: body.role,
      schoolId,
      status: "active"
    });

    // An admin-created account is confirmed and approved on the spot.
    await query(
      `UPDATE dbo.users
       SET email_verified_at = SYSUTCDATETIME(), approved_at = SYSUTCDATETIME(), approved_by_user_id = @actor
       WHERE id = @id`,
      { id: userId, actor: req.auth!.userId }
    );

    const created = await findUserById(userId);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "user.created",
        entityType: "user",
        entityId: userId,
        after: { email: body.email, role: body.role, schoolId, status: "active" },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for user creation")
    );
    res.status(201).json({ user: created ? toPublicUser(created) : null });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// GET /api/users/:id
// ---------------------------------------------------------------------------
usersRouter.get("/:id", requireRole("ssa_admin", "ssa_staff"), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const user = await findUserById(id);
    if (!user) throw new HttpError(404, "NOT_FOUND", "User not found.");
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/users/:id/approve
// ---------------------------------------------------------------------------
usersRouter.post("/:id/approve", requireRole("ssa_admin", "ssa_staff"), validateBody(approveSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as { role?: "ssa_admin" | "ssa_staff" | "school_staff"; schoolId?: number | null };

    const user = await findUserById(id);
    if (!user) throw new HttpError(404, "NOT_FOUND", "User not found.");
    if (!user.email_verified_at) {
      throw new HttpError(409, "EMAIL_NOT_VERIFIED", "This person has not confirmed their email address yet.");
    }
    if (user.status === "active") {
      throw new HttpError(409, "ALREADY_APPROVED", "This account is already approved.");
    }
    if (req.auth!.role !== "ssa_admin" && body.role === "ssa_admin") {
      throw new HttpError(403, "FORBIDDEN", "Only an SSA administrator can grant administrator access.");
    }

    const role = body.role ?? user.role;
    const schoolId = body.schoolId !== undefined ? body.schoolId : user.school_id;
    if (role === "school_staff" && !schoolId) {
      throw new HttpError(422, "INVALID_SCHOOL", "School staff must be linked to a school.");
    }
    if (role !== "school_staff" && schoolId) {
      throw new HttpError(422, "INVALID_SCHOOL", "SSA staff are not linked to a single school.");
    }

    await approveUser(id, req.auth!.userId, role, role === "school_staff" ? schoolId : null);
    const updated = await findUserById(id);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "user.approved",
        entityType: "user",
        entityId: id,
        before: { status: user.status, role: user.role, schoolId: user.school_id },
        after: { status: "active", role, schoolId },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for approval")
    );
    res.json({ user: updated ? toPublicUser(updated) : null });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/users/:id/reject
// ---------------------------------------------------------------------------
usersRouter.post("/:id/reject", requireRole("ssa_admin", "ssa_staff"), validateBody(rejectSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const { reason } = req.body as { reason?: string };
    const user = await findUserById(id);
    if (!user) throw new HttpError(404, "NOT_FOUND", "User not found.");
    if (user.role === "ssa_admin" && user.status === "active") {
      throw new HttpError(409, "PROTECTED", "An active administrator cannot be rejected here.");
    }
    await rejectUser(id, req.auth!.userId, reason ?? null);
    await revokeAllRefreshTokens(id);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "user.rejected",
        entityType: "user",
        entityId: id,
        before: { status: user.status },
        after: { status: "rejected", reason: reason ?? null },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for rejection")
    );
    res.json({ message: "Access request rejected." });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// POST /api/users/:id/reset-password — SSA staff set a new password for an account
// ---------------------------------------------------------------------------
usersRouter.post(
  "/:id/reset-password",
  requireRole("ssa_admin", "ssa_staff"),
  validateBody(resetUserPasswordSchema),
  async (req, res, next) => {
    try {
      const id = parseIdParam(req);
      const { password } = req.body as { password: string };
      const user = await findUserById(id);
      if (!user) throw new HttpError(404, "NOT_FOUND", "User not found.");

      await setPasswordHash(id, await hashPassword(password));
      await revokeAllRefreshTokens(id);
      await audit(
        {
          actorUserId: req.auth!.userId,
          actorLabel: req.auth!.email,
          action: "user.password_reset_by_staff",
          entityType: "user",
          entityId: id,
          after: { email: user.email, role: user.role },
          ip: clientIp(req)
        },
        (err) => logger.error({ err }, "Audit write failed for staff password reset")
      );
      res.json({ message: "Password reset. The user has been signed out and must use the new password." });
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// PATCH /api/users/:id — role, school, status, name
// ---------------------------------------------------------------------------
usersRouter.patch("/:id", requireRole("ssa_admin", "ssa_staff"), validateBody(updateUserSchema), async (req, res, next) => {
  try {
    const id = parseIdParam(req);
    const body = req.body as {
      role?: "ssa_admin" | "ssa_staff" | "school_staff";
      schoolId?: number | null;
      status?: "active" | "disabled";
      firstName?: string;
      lastName?: string;
    };
    const user = await findUserById(id);
    if (!user) throw new HttpError(404, "NOT_FOUND", "User not found.");

    const nextRole = body.role ?? user.role;
    const nextSchool = body.schoolId !== undefined ? body.schoolId : user.school_id;
    if (nextRole === "school_staff" && !nextSchool) {
      throw new HttpError(422, "INVALID_SCHOOL", "School staff must be linked to a school.");
    }
    if (nextRole !== "school_staff" && nextSchool) {
      throw new HttpError(422, "INVALID_SCHOOL", "SSA staff are not linked to a single school.");
    }
    if (id === req.auth!.userId && (body.status === "disabled" || body.role !== undefined)) {
      throw new HttpError(409, "PROTECTED", "You cannot change your own role or disable your own account.");
    }
    // Only an administrator may grant or revoke administrator access or change roles.
    if (req.auth!.role !== "ssa_admin" && (body.role !== undefined || body.status === "disabled")) {
      throw new HttpError(403, "FORBIDDEN", "Only an SSA administrator can change roles or disable accounts.");
    }

    await updateUserFields(id, {
      role: body.role,
      schoolId: body.schoolId,
      status: body.status,
      firstName: body.firstName,
      lastName: body.lastName
    });
    if (body.status === "disabled") await revokeAllRefreshTokens(id);

    const updated = await findUserById(id);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "user.updated",
        entityType: "user",
        entityId: id,
        before: { role: user.role, schoolId: user.school_id, status: user.status },
        after: body,
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for user update")
    );
    res.json({ user: updated ? toPublicUser(updated) : null });
  } catch (err) {
    next(err);
  }
});
