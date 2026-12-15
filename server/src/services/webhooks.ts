import { z } from "zod";
import { query } from "../db/pool.js";
import { decryptSecret, encryptSecret } from "../auth/crypto.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

export interface WebhookRow {
  id: number;
  name: string;
  url: string;
  timeout_ms: number;
  auth_header: string | null;
  auth_value_enc: string | null;
  is_active: boolean;
  sort_order: number;
  last_checked_at: Date | null;
  last_check_ok: boolean | null;
  last_check_status: number | null;
  last_check_ms: number | null;
  updated_at: Date;
}

export interface WebhookConfig {
  id: number;
  name: string;
  url: string;
  timeoutMs: number;
  authHeader: string | null;
  authValue: string | null;
}

export function toApi(row: WebhookRow) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    timeoutMs: row.timeout_ms,
    authHeader: row.auth_header ?? "",
    // The secret itself is never returned.
    authValueSet: Boolean(row.auth_value_enc),
    isActive: row.is_active,
    sortOrder: row.sort_order,
    lastCheckedAt: row.last_checked_at?.toISOString() ?? null,
    lastCheckOk: row.last_check_ok,
    lastCheckStatus: row.last_check_status,
    lastCheckMs: row.last_check_ms,
    updatedAt: row.updated_at.toISOString()
  };
}

export type WebhookApi = ReturnType<typeof toApi>;

/**
 * Active endpoints for validation. When the table is empty (e.g. a fresh
 * database before the backfill runs) the environment URL is used, so
 * validation keeps working exactly as it did before this table existed.
 */
export async function activeWebhooks(): Promise<WebhookConfig[]> {
  const rows = await query<WebhookRow>(
    `SELECT * FROM dbo.student_id_webhooks WHERE is_active = 1 ORDER BY sort_order, id`
  );
  if (rows.recordset.length === 0) {
    // Only fall back to the environment URL when the table has no rows at all
    // (a fresh database before the backfill runs). If rows exist and every one
    // is toggled off, the admin has deliberately disabled validation.
    const any = await query<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.student_id_webhooks`);
    if ((any.recordset[0]?.n ?? 0) > 0) return [];
    const fallback = env.STUDENT_ID_WEBHOOK_URL.trim();
    if (!fallback) return [];
    return [
      {
        id: 0,
        name: "Environment",
        url: fallback,
        timeoutMs: env.STUDENT_ID_TIMEOUT_MS,
        authHeader: env.STUDENT_ID_AUTH_HEADER.trim() || null,
        authValue: env.STUDENT_ID_AUTH_VALUE || null
      }
    ];
  }
  return rows.recordset.map((row) => ({
    id: row.id,
    name: row.name,
    url: row.url,
    timeoutMs: row.timeout_ms,
    authHeader: row.auth_header,
    authValue: decryptOrNull(row.auth_value_enc)
  }));
}

function decryptOrNull(encrypted: string | null): string | null {
  if (!encrypted) return null;
  try {
    return decryptSecret(encrypted);
  } catch (err) {
    logger.error({ err }, "Could not decrypt a Student ID webhook auth value");
    return null;
  }
}

/** Records the outcome of a manual or automatic check on one endpoint. */
export async function recordCheck(
  webhookId: number,
  result: { ok: boolean; status: number; latencyMs: number }
): Promise<void> {
  if (webhookId <= 0) return; // environment fallback has no row
  await query(
    `
    UPDATE dbo.student_id_webhooks
    SET last_checked_at = SYSUTCDATETIME(), last_check_ok = @ok,
        last_check_status = @status, last_check_ms = @ms, updated_at = SYSUTCDATETIME()
    WHERE id = @id
    `,
    { id: webhookId, ok: result.ok, status: result.status, ms: result.latencyMs }
  );
}

const urlSchema = z
  .string()
  .trim()
  .min(1, "Enter the webhook URL")
  .max(2000)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      if (env.NODE_ENV === "production") return parsed.protocol === "https:";
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }, "Enter a valid URL (https:// is required in production)");

export const createWebhookSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  url: urlSchema,
  timeoutMs: z.coerce.number().int().min(1000).max(60000).default(10000),
  authHeader: z.string().trim().max(100).optional(),
  authValue: z.string().max(2000).optional(),
  isActive: z.boolean().optional()
});

export const updateWebhookSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    url: urlSchema.optional(),
    timeoutMs: z.coerce.number().int().min(1000).max(60000).optional(),
    authHeader: z.string().trim().max(100).nullable().optional(),
    authValue: z.string().max(2000).nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export function encryptAuthValue(value: string | undefined | null): string | null {
  if (!value) return null;
  return encryptSecret(value);
}
