import { query } from "../db/pool.js";

export interface AuditEntry {
  actorUserId: number | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string | number | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/**
 * Appends an audit row. Never throws into the caller: losing the audit write
 * must not fail the user's request, but it is logged loudly.
 */
export async function audit(entry: AuditEntry, onError?: (err: unknown) => void): Promise<void> {
  try {
    await query(
      `
      INSERT INTO dbo.audit_log (actor_user_id, actor_label, action, entity_type, entity_id, before_json, after_json, ip)
      VALUES (@actorUserId, @actorLabel, @action, @entityType, @entityId, @before, @after, @ip)
      `,
      {
        actorUserId: entry.actorUserId,
        actorLabel: entry.actorLabel,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId === null ? null : String(entry.entityId),
        before: entry.before === undefined ? null : JSON.stringify(entry.before),
        after: entry.after === undefined ? null : JSON.stringify(entry.after),
        ip: entry.ip ?? null
      }
    );
  } catch (err) {
    onError?.(err);
  }
}

export interface AuditRow {
  id: number;
  actor_user_id: number | null;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  ip: string | null;
  created_at: Date;
}

export async function listAudit(filter: {
  action?: string;
  entityType?: string;
  actorUserId?: number;
  q?: string;
  limit: number;
  offset: number;
}): Promise<{ rows: AuditRow[]; total: number }> {
  const where: string[] = ["1 = 1"];
  const params: Record<string, string | number> = {};
  if (filter.action) {
    where.push("action = @action");
    params["action"] = filter.action;
  }
  if (filter.entityType) {
    where.push("entity_type = @entityType");
    params["entityType"] = filter.entityType;
  }
  if (filter.actorUserId) {
    where.push("actor_user_id = @actorUserId");
    params["actorUserId"] = filter.actorUserId;
  }
  if (filter.q) {
    where.push("(actor_label LIKE @q OR action LIKE @q OR entity_type LIKE @q OR entity_id LIKE @q OR before_json LIKE @q OR after_json LIKE @q)");
    params["q"] = `%${filter.q}%`;
  }
  const clause = where.join(" AND ");
  const total = await query<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.audit_log WHERE ${clause}`, params);
  const rows = await query<AuditRow>(
    `SELECT * FROM dbo.audit_log WHERE ${clause}
     ORDER BY created_at DESC, id DESC
     OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
    { ...params, offset: filter.offset, limit: filter.limit }
  );
  return { rows: rows.recordset, total: total.recordset[0]?.n ?? 0 };
}
