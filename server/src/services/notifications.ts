import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

export type NotificationType =
  | "submission_flagged"
  | "student_id_invalid"
  | "student_id_error"
  | "school_match_review"
  | "approval_pending"
  | "submission_reviewed"
  | "submission_shared";

export interface NotificationInput {
  type: NotificationType;
  title: string;
  body?: string | null;
  linkPath?: string | null;
  submissionId?: number | null;
  /** Who triggered it (NULL for system-generated notifications). */
  createdByUserId?: number | null;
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

/** SQL Server error number for "Invalid column name" (hand-applied migration). */
function isMissingColumn(err: unknown): boolean {
  return (err as { number?: number } | null)?.number === 207;
}

/**
 * Inserts one row per recipient. Never throws — a notification must not fail
 * the action. `created_by_user_id` comes from a hand-applied migration: if the
 * column is missing the row is written without it.
 */
export async function insertForUsers(userIds: number[], input: NotificationInput): Promise<void> {
  const unique = Array.from(new Set(userIds));
  if (unique.length === 0) return;
  for (const userId of unique) {
    const params = {
      userId,
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body ? input.body.slice(0, 500) : null,
      linkPath: input.linkPath ?? null,
      submissionId: input.submissionId ?? null,
      createdByUserId: input.createdByUserId ?? null
    };
    try {
      await query(
        `
        INSERT INTO dbo.notifications (user_id, type, title, body, link_path, submission_id, created_by_user_id)
        VALUES (@userId, @type, @title, @body, @linkPath, @submissionId, @createdByUserId)
        `,
        params
      );
    } catch (err) {
      if (!isMissingColumn(err)) {
        logger.error({ err, userId, type: input.type }, "Could not insert notification");
        continue;
      }
      await query(
        `
        INSERT INTO dbo.notifications (user_id, type, title, body, link_path, submission_id)
        VALUES (@userId, @type, @title, @body, @linkPath, @submissionId)
        `,
        params
      ).catch((err2) => logger.error({ err: err2, userId, type: input.type }, "Could not insert notification"));
    }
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

export type NotificationFilter = "all" | "unread" | "read" | "archived" | "sent";

export interface SentShareRow {
  /** A representative notification id (the first recipient row of the share). */
  id: number;
  submissionId: number | null;
  publicId: string | null;
  studentName: string | null;
  /** The share note (the body minus the "Shared by <name>" prefix). */
  note: string | null;
  /** Names of the people the submission was shared with. */
  recipients: string[];
  createdAt: Date;
}

/**
 * "Sent" history: share notifications the caller created, grouped into one
 * entry per share event (same submission + note + minute — the rows of one
 * share are inserted together). Newest first.
 */
export async function listSentShares(
  userId: number,
  limit = 100
): Promise<{ rows: SentShareRow[]; total: number }> {
  const capped = Math.min(Math.max(limit, 1), 200);
  const rows = await query<{
    id: number;
    submission_id: number | null;
    public_id: string | null;
    student_name: string | null;
    body: string | null;
    recipient: string | null;
    created_at: Date;
    share_key: string;
  }>(
    `SELECT n.id, n.submission_id, s.public_id,
            CASE WHEN s.id IS NULL THEN NULL ELSE s.student_first_name + ' ' + s.student_last_name END AS student_name,
            n.body,
            CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name + ' ' + u.last_name END AS recipient,
            n.created_at,
            CAST(n.submission_id AS NVARCHAR(20)) + '|' + ISNULL(n.body, '') + '|' +
              CONVERT(NVARCHAR(16), n.created_at, 120) AS share_key
     FROM dbo.notifications n
     LEFT JOIN dbo.users u ON u.id = n.user_id
     LEFT JOIN dbo.submissions s ON s.id = n.submission_id
     WHERE n.created_by_user_id = @userId AND n.type = 'submission_shared'
     ORDER BY n.created_at DESC, n.id DESC`,
    { userId }
  );
  // Group the per-recipient rows into one entry per share event.
  const groups = new Map<string, SentShareRow>();
  for (const r of rows.recordset) {
    const key = r.share_key;
    const existing = groups.get(key);
    const recipient = r.recipient ?? "Unknown";
    if (existing) {
      if (!existing.recipients.includes(recipient)) existing.recipients.push(recipient);
      continue;
    }
    const body = r.body ?? "";
    const noteMatch = /^Shared by [^·]+(?:·\s*(.*))?$/.exec(body);
    groups.set(key, {
      id: r.id,
      submissionId: r.submission_id,
      publicId: r.public_id,
      studentName: r.student_name,
      note: noteMatch?.[1]?.trim() || null,
      recipients: [recipient],
      createdAt: r.created_at
    });
  }
  const all = Array.from(groups.values());
  return { rows: all.slice(0, capped), total: all.length };
}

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

/** Marks a notification unread again (clears read_at). */
export async function markNotificationUnread(userId: number, id: number): Promise<boolean> {
  const result = await query<{ id: number }>(
    `UPDATE dbo.notifications SET read_at = NULL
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
