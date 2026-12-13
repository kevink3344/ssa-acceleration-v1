import { query } from "../db/pool.js";
import { env } from "../config/env.js";
import { generateToken, hashToken } from "./crypto.js";

type TokenTable = "email_verification_tokens" | "password_reset_tokens";

const TABLE: Record<TokenTable, string> = {
  email_verification_tokens: "dbo.email_verification_tokens",
  password_reset_tokens: "dbo.password_reset_tokens"
};

/** Creates a single-use token and returns the raw value to hand to the user. */
export async function issueToken(
  table: TokenTable,
  userId: number,
  ttlMinutes: number
): Promise<{ raw: string; expiresAt: Date }> {
  // Invalidate any outstanding token of the same kind for this user.
  await query(`UPDATE ${TABLE[table]} SET used_at = SYSUTCDATETIME() WHERE user_id = @userId AND used_at IS NULL`, {
    userId
  });
  const { raw, hash } = generateToken();
  const result = await query<{ expires_at: Date }>(
    `SET NOCOUNT ON;
DECLARE @out TABLE (expires_at DATETIME2(3));
INSERT INTO ${TABLE[table]} (user_id, token_hash, expires_at)
OUTPUT INSERTED.expires_at INTO @out (expires_at)
VALUES (@userId, @hash, DATEADD(MINUTE, @ttl, SYSUTCDATETIME()));
SELECT expires_at FROM @out;`,
    { userId, hash, ttl: ttlMinutes }
  );
  return { raw, expiresAt: result.recordset[0]!.expires_at };
}

/** Consumes a token atomically: returns the user id, or null if invalid/used/expired. */
export async function consumeToken(table: TokenTable, rawToken: string): Promise<number | null> {
  const hash = hashToken(rawToken);
  const result = await query<{ user_id: number }>(
    `UPDATE ${TABLE[table]}
     SET used_at = SYSUTCDATETIME()
     OUTPUT INSERTED.user_id
     WHERE token_hash = @hash AND used_at IS NULL AND expires_at > SYSUTCDATETIME()`,
    { hash }
  );
  return result.recordset[0]?.user_id ?? null;
}

// ---------------------------------------------------------------------------
// Refresh tokens (rotated on every use)
// ---------------------------------------------------------------------------

export async function issueRefreshToken(userId: number): Promise<string> {
  const { raw, hash } = generateToken(48);
  await query(
    `INSERT INTO dbo.refresh_tokens (user_id, token_hash, expires_at)
     VALUES (@userId, @hash, DATEADD(DAY, @days, SYSUTCDATETIME()))`,
    { userId, hash, days: env.JWT_REFRESH_TTL_DAYS }
  );
  return raw;
}

/**
 * Rotates a refresh token. Returns the user id and the replacement token, or
 * null when the token is unknown, expired, or already revoked (reuse).
 */
export async function rotateRefreshToken(rawToken: string): Promise<{ userId: number; next: string } | null> {
  const hash = hashToken(rawToken);
  const existing = await query<{ id: number; user_id: number; revoked_at: Date | null; expires_at: Date }>(
    `SELECT id, user_id, revoked_at, expires_at FROM dbo.refresh_tokens WHERE token_hash = @hash`,
    { hash }
  );
  const row = existing.recordset[0];
  if (!row) return null;
  if (row.revoked_at || row.expires_at.getTime() <= Date.now()) {
    // Reuse of a rotated token: revoke the whole family for this user.
    await query(`UPDATE dbo.refresh_tokens SET revoked_at = SYSUTCDATETIME() WHERE user_id = @userId AND revoked_at IS NULL`, {
      userId: row.user_id
    });
    return null;
  }
  const next = await issueRefreshToken(row.user_id);
  await query(
    `UPDATE dbo.refresh_tokens SET revoked_at = SYSUTCDATETIME(), replaced_by_hash = @nextHash WHERE id = @id`,
    { id: row.id, nextHash: hashToken(next) }
  );
  return { userId: row.user_id, next };
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  await query(`UPDATE dbo.refresh_tokens SET revoked_at = SYSUTCDATETIME() WHERE token_hash = @hash AND revoked_at IS NULL`, {
    hash: hashToken(rawToken)
  });
}

export async function revokeAllRefreshTokens(userId: number): Promise<void> {
  await query(`UPDATE dbo.refresh_tokens SET revoked_at = SYSUTCDATETIME() WHERE user_id = @userId AND revoked_at IS NULL`, {
    userId
  });
}
