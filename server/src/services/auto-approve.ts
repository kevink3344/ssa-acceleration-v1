import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

/**
 * Auto-approve new registrations.
 *
 * Two rows in dbo.settings:
 *   auto_approve_registrations — "1" when on, "0"/absent when off
 *   auto_approve_until         — ISO-8601 timestamp, or NULL for no end time
 *
 * The "until" is checked at email-verification time, so an expired window
 * behaves as off without any scheduled job. Existing pending accounts are
 * never retroactively approved.
 */

export const AUTO_APPROVE_ENABLED_KEY = "auto_approve_registrations";
export const AUTO_APPROVE_UNTIL_KEY = "auto_approve_until";

export interface AutoApproveSetting {
  enabled: boolean;
  until: string | null;
  /** True when enabled and (no end time or the end time is in the future). */
  active: boolean;
}

function parseUntil(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString();
}

export function evaluateAutoApprove(enabledRaw: string | null | undefined, untilRaw: string | null | undefined, now = Date.now()): AutoApproveSetting {
  const enabled = enabledRaw === "1" || enabledRaw === "true";
  const until = parseUntil(untilRaw);
  const active = enabled && (until === null || Date.parse(until) > now);
  return { enabled, until, active };
}

/** Reads the two setting rows. A corrupt or missing value means off. */
export async function getAutoApproveSetting(): Promise<AutoApproveSetting> {
  try {
    const rows = await query<{ setting_key: string; setting_value: string | null }>(
      `SELECT setting_key, setting_value FROM dbo.settings WHERE setting_key IN (@enabledKey, @untilKey)`,
      { enabledKey: AUTO_APPROVE_ENABLED_KEY, untilKey: AUTO_APPROVE_UNTIL_KEY }
    );
    const map: Record<string, string | null> = {};
    for (const row of rows.recordset) map[row.setting_key] = row.setting_value;
    return evaluateAutoApprove(map[AUTO_APPROVE_ENABLED_KEY], map[AUTO_APPROVE_UNTIL_KEY]);
  } catch (err) {
    logger.error({ err }, "Could not read auto-approve setting; treating as off");
    return { enabled: false, until: null, active: false };
  }
}

/** The one check the email-verification path calls. */
export async function isAutoApproveActive(): Promise<boolean> {
  return (await getAutoApproveSetting()).active;
}
