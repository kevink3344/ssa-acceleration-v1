import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

export type NotificationType =
  | "submission_flagged"
  | "student_id_invalid"
  | "student_id_error"
  | "school_match_review"
  | "approval_pending"
  | "submission_reviewed";

export interface NotificationInput {
  type: NotificationType;
  title: string;
  body?: string | null;
  linkPath?: string | null;
  submissionId?: number | null;
}

interface RecipientRow {
  id: number;
}

/** Active users in the given roles (school staff optionally pinned to a school). */
async function recipientsForRoles(roles: string[], schoolId?: number | null): Promise<number[]> {
  const params: Record<string, string | number> = {};
  const roleParams = roles.map((role, i) => {
    const key = `role${i}`;
    params[key] = role;
    return `@${key}`;
  });
  let sql = `SELECT id FROM dbo.users WHERE status = 'active' AND role IN (${roleParams.join(", ")})`;
  if (schoolId !== undefined && schoolId !== null) {
    sql += ` AND school_id = @schoolId`;
    params["schoolId"] = schoolId;
  }
  const result = await query<RecipientRow>(sql, params);
  return result.recordset.map((r) => r.id);
}

/** Inserts one row per recipient. Never throws — a notification must not fail the action. */
async function insertForUsers(userIds: number[], input: NotificationInput): Promise<void> {
  const unique = Array.from(new Set(userIds));
  if (unique.length === 0) return;
  for (const userId of unique) {
    await query(
      `
      INSERT INTO dbo.notifications (user_id, type, title, body, link_path, submission_id)
      VALUES (@userId, @type, @title, @body, @linkPath, @submissionId)
      `,
      {
        userId,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body ? input.body.slice(0, 500) : null,
        linkPath: input.linkPath ?? null,
        submissionId: input.submissionId ?? null
      }
    ).catch((err) => logger.error({ err, userId, type: input.type }, "Could not insert notification"));
  }
}

export async function notifySsStaff(input: NotificationInput): Promise<void> {
  try {
    const ids = await recipientsForRoles(["ssa_admin", "ssa_staff"]);
    await insertForUsers(ids, input);
  } catch (err) {
    logger.error({ err, type: input.type }, "Could not notify SSA staff");
  }
}

export async function notifyAdmins(input: NotificationInput): Promise<void> {
  try {
    const ids = await recipientsForRoles(["ssa_admin"]);
    await insertForUsers(ids, input);
  } catch (err) {
    logger.error({ err, type: input.type }, "Could not notify admins");
  }
}

export async function notifySchoolStaff(schoolId: number | null, input: NotificationInput): Promise<void> {
  if (schoolId === null) return;
  try {
    const ids = await recipientsForRoles(["school_staff"], schoolId);
    await insertForUsers(ids, input);
  } catch (err) {
    logger.error({ err, type: input.type, schoolId }, "Could not notify school staff");
  }
}

export interface NotificationRow {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link_path: string | null;
  submission_id: number | null;
  read_at: Date | null;
  archived_at: Date | null;
  created_at: Date;
}

export type NotificationFilter = "all" | "unread" | "read" | "archived";

export async function listNotifications(
  userId: number,
  options: { filter?: NotificationFilter; limit?: number } = {}
): Promise<{ rows: NotificationRow[]; unread: number; total: number }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const filter = options.filter ?? "all";
  const where =
    filter === "unread"
      ? "user_id = @userId AND read_at IS NULL AND archived_at IS NULL"
      : filter === "read"
        ? "user_id = @userId AND read_at IS NOT NULL AND archived_at IS NULL"
        : filter === "archived"
          ? "user_id = @userId AND archived_at IS NOT NULL"
          : "user_id = @userId AND archived_at IS NULL";
  const rows = await query<NotificationRow>(
    `SELECT TOP (@limit) id, type, title, body, link_path, submission_id, read_at, archived_at, created_at
     FROM dbo.notifications WHERE ${where} ORDER BY created_at DESC, id DESC`,
    { userId, limit }
  );
  const counts = await query<{ unread: number; total: number }>(
    `SELECT
       SUM(CASE WHEN read_at IS NULL AND archived_at IS NULL THEN 1 ELSE 0 END) AS unread,
       SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS total
     FROM dbo.notifications WHERE user_id = @userId`,
    { userId }
  );
  return {
    rows: rows.recordset,
    unread: counts.recordset[0]?.unread ?? 0,
    total: counts.recordset[0]?.total ?? 0
  };
}

export async function archiveNotification(userId: number, id: number, archived: boolean): Promise<boolean> {
  const result = await query<{ id: number }>(
    archived
      ? `UPDATE dbo.notifications SET archived_at = COALESCE(archived_at, SYSUTCDATETIME())
         OUTPUT INSERTED.id WHERE id = @id AND user_id = @userId`
      : `UPDATE dbo.notifications SET archived_at = NULL
         OUTPUT INSERTED.id WHERE id = @id AND user_id = @userId`,
    { id, userId }
  );
  return result.recordset.length > 0;
}

export async function markNotificationRead(userId: number, id: number): Promise<boolean> {
  const result = await query<{ id: number }>(
    `UPDATE dbo.notifications SET read_at = COALESCE(read_at, SYSUTCDATETIME())
     OUTPUT INSERTED.id WHERE id = @id AND user_id = @userId`,
    { id, userId }
  );
  return result.recordset.length > 0;
}

export async function markAllNotificationsRead(userId: number): Promise<void> {
  await query(
    `UPDATE dbo.notifications SET read_at = SYSUTCDATETIME()
     WHERE user_id = @userId AND read_at IS NULL AND archived_at IS NULL`,
    { userId }
  );
}
