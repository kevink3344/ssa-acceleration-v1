import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam } from "../middleware/validate.js";
import {
  archiveNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  type NotificationFilter,
  type NotificationRow
} from "../services/notifications.js";

export const notificationsRouter: Router = Router();

notificationsRouter.use(requireAuth);

function toApi(row: NotificationRow) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    linkPath: row.link_path,
    submissionId: row.submission_id,
    readAt: row.read_at?.toISOString() ?? null,
    archivedAt: row.archived_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString()
  };
}

const FILTERS: NotificationFilter[] = ["all", "unread", "read", "archived"];

// GET /api/notifications?filter=all|unread|read|archived&limit=30
notificationsRouter.get("/", async (req, res, next) => {
  try {
    const raw = typeof req.query["filter"] === "string" ? req.query["filter"] : "all";
    const filter: NotificationFilter = (FILTERS as string[]).includes(raw) ? (raw as NotificationFilter) : "all";
    const limitRaw = typeof req.query["limit"] === "string" ? Number(req.query["limit"]) : undefined;
    const limit = Number.isFinite(limitRaw) ? limitRaw : undefined;
    const { rows, unread, total } = await listNotifications(req.auth!.userId, { filter, limit });
    res.json({ notifications: rows.map(toApi), unread, total });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/:id/archive — body { archived?: boolean } (default true)
notificationsRouter.post("/:id/archive", async (req, res, next) => {
  try {
    const archived = (req.body as { archived?: boolean } | undefined)?.archived !== false;
    const ok = await archiveNotification(req.auth!.userId, parseIdParam(req), archived);
    if (!ok) throw new HttpError(404, "NOT_FOUND", "Notification not found.");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/:id/read
notificationsRouter.post("/:id/read", async (req, res, next) => {
  try {
    const ok = await markNotificationRead(req.auth!.userId, parseIdParam(req));
    if (!ok) throw new HttpError(404, "NOT_FOUND", "Notification not found.");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/:id/unread — mark a notification unread again
notificationsRouter.post("/:id/unread", async (req, res, next) => {
  try {
    const ok = await markNotificationUnread(req.auth!.userId, parseIdParam(req));
    if (!ok) throw new HttpError(404, "NOT_FOUND", "Notification not found.");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/read-all
notificationsRouter.post("/read-all", async (req, res, next) => {
  try {
    await markAllNotificationsRead(req.auth!.userId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
