import { Router } from "express";
import { audit } from "../auth/audit.js";
import { approveSchema, rejectSchema, updateUserSchema, roleSchema, userStatusSchema } from "../auth/schemas.js";
import {
  approveUser,
  findUserById,
  listUsers,
  rejectUser,
  toPublicUser,
  updateUserFields
} from "../auth/users-repo.js";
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
usersRouter.get("/", requireRole("ssa_admin"), async (req, res, next) => {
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
// GET /api/users/:id
// ---------------------------------------------------------------------------
usersRouter.get("/:id", requireRole("ssa_admin"), async (req, res, next) => {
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
usersRouter.post("/:id/approve", requireRole("ssa_admin"), validateBody(approveSchema), async (req, res, next) => {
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
usersRouter.post("/:id/reject", requireRole("ssa_admin"), validateBody(rejectSchema), async (req, res, next) => {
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
// PATCH /api/users/:id — role, school, status, name
// ---------------------------------------------------------------------------
usersRouter.patch("/:id", requireRole("ssa_admin"), validateBody(updateUserSchema), async (req, res, next) => {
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
