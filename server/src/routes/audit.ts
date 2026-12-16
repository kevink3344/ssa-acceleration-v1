import { Router } from "express";
import { listAudit } from "../auth/audit.js";
import { normalizeIp, requireAuth, requireRole } from "../middleware/auth.js";
import { pagination } from "../middleware/validate.js";

export const auditRouter: Router = Router();

auditRouter.use(requireAuth, requireRole("ssa_admin", "ssa_staff"));

auditRouter.get("/", async (req, res, next) => {
  try {
    const { limit, offset } = pagination(req, 50, 200);
    const action = typeof req.query["action"] === "string" ? req.query["action"] : undefined;
    const entityType = typeof req.query["entityType"] === "string" ? req.query["entityType"] : undefined;
    const actorUserId =
      typeof req.query["actorUserId"] === "string" ? Number(req.query["actorUserId"]) : undefined;

    const q = typeof req.query["q"] === "string" && req.query["q"].trim() ? req.query["q"].trim() : undefined;

    const { rows, total } = await listAudit({
      action,
      entityType,
      actorUserId: Number.isInteger(actorUserId) ? actorUserId : undefined,
      q,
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
        ip: normalizeIp(r.ip),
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

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// GET /api/audit/export.csv — the filtered audit trail
auditRouter.get("/export.csv", async (req, res, next) => {
  try {
    const action = typeof req.query["action"] === "string" ? req.query["action"] : undefined;
    const entityType = typeof req.query["entityType"] === "string" ? req.query["entityType"] : undefined;
    const actorUserId =
      typeof req.query["actorUserId"] === "string" ? Number(req.query["actorUserId"]) : undefined;
    const q = typeof req.query["q"] === "string" && req.query["q"].trim() ? req.query["q"].trim() : undefined;

    const { rows } = await listAudit({
      action,
      entityType,
      actorUserId: Number.isInteger(actorUserId) ? actorUserId : undefined,
      q,
      limit: 5000,
      offset: 0
    });
    const header = ["When", "User", "Action", "Entity", "Entity ID", "Before", "After", "IP"];
    const lines = [header.map(csvCell).join(",")];
    for (const r of rows) {
      lines.push(
        [
          r.created_at.toISOString(),
          r.actor_label,
          r.action,
          r.entity_type,
          r.entity_id,
          r.before_json,
          r.after_json,
          normalizeIp(r.ip)
        ]
          .map(csvCell)
          .join(",")
      );
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="ssa-audit-${stamp}.csv"`);
    res.send("\uFEFF" + lines.join("\r\n"));
  } catch (err) {
    next(err);
  }
});