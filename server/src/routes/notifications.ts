import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { parseIdParam } from "../middleware/validate.js";
import {
  archiveNotification,
  listNotifications,
  listSentShares,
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

const FILTERS: NotificationFilter[] = ["all", "unread", "read", "archived", "sent"];

// GET /api/notifications?filter=all|unread|read|archived|sent&limit=30
notificationsRouter.get("/", async (req, res, next) => {
  try {
    const raw = typeof req.query["filter"] === "string" ? req.query["filter"] : "all";
    const filter: NotificationFilter = (FILTERS as string[]).includes(raw) ? (raw as NotificationFilter) : "all";
    const limitRaw = typeof req.query["limit"] === "string" ? Number(req.query["limit"]) : undefined;
    const limit = Number.isFinite(limitRaw) ? limitRaw : undefined;
    if (filter === "sent") {
      // "Sent" history: shares the caller sent, grouped per share event.
      const { rows, total } = await listSentShares(req.auth!.userId, limit ?? 100);
      const counts = await listNotifications(req.auth!.userId, { filter: "all", limit: 1 });
      res.json({
        notifications: rows.map((r) => ({
          id: r.id,
          type: "submission_shared",
          title: r.publicId ? `Shared ${r.publicId}` : "Shared a submission",
          body: r.note ?? (r.studentName ? `${r.studentName} · to ${r.recipients.join(", ")}` : `To ${r.recipients.join(", ")}`),
          linkPath: r.submissionId !== null ? `/submissions?submissionId=${r.submissionId}` : null,
          submissionId: r.submissionId,
          readAt: null,
          archivedAt: null,
          createdAt: r.createdAt.toISOString(),
          recipients: r.recipients,
          studentName: r.studentName,
          publicId: r.publicId,
          note: r.note
        })),
        unread: counts.unread,
        total
      });
      return;
    }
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
