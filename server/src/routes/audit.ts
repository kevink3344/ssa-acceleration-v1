import { Router } from "express";
import { listAudit } from "../auth/audit.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { pagination } from "../middleware/validate.js";

export const auditRouter: Router = Router();

auditRouter.use(requireAuth, requireRole("ssa_admin"));

auditRouter.get("/", async (req, res, next) => {
  try {
    const { limit, offset } = pagination(req, 50, 200);
    const action = typeof req.query["action"] === "string" ? req.query["action"] : undefined;
    const entityType = typeof req.query["entityType"] === "string" ? req.query["entityType"] : undefined;
    const actorUserId =
      typeof req.query["actorUserId"] === "string" ? Number(req.query["actorUserId"]) : undefined;

    const { rows, total } = await listAudit({
      action,
      entityType,
      actorUserId: Number.isInteger(actorUserId) ? actorUserId : undefined,
      limit,
      offset
    });
    res.json({
      entries: rows.map((r) => ({
        id: r.id,
        actorUserId: r.actor_user_id,
        actorLabel: r.actor_label,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        before: r.before_json ? JSON.parse(r.before_json) : null,
        after: r.after_json ? JSON.parse(r.after_json) : null,
        ip: r.ip,
        createdAt: r.created_at.toISOString()
      })),
      total,
      page: Math.floor(offset / limit) + 1,
      limit
    });
  } catch (err) {
    next(err);
  }
});
