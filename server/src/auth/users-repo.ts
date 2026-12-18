import { query } from "../db/pool.js";
import { revokeAllRefreshTokens } from "./tokens-repo.js";
import type { PublicUser, Role, UserStatus } from "./schemas.js";

interface UserRow {
  id: number;
  email: string;
  email_normalized: string;
  password_hash: string;
  first_name: string;
  last_name: string;
  role: Role;
  school_id: number | null;
  school_name: string | null;
  status: UserStatus;
  email_verified_at: Date | null;
  approved_at: Date | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  failed_login_count: number;
  locked_until: Date | null;
  last_login_at: Date | null;
  created_at: Date;
}

export type UserRecord = UserRow;

const SELECT_USER = `
  SELECT u.id, u.email, u.email_normalized, u.password_hash, u.first_name, u.last_name,
         u.role, u.school_id, s.name AS school_name, u.status, u.email_verified_at,
         u.approved_at, u.rejected_at, u.rejection_reason, u.failed_login_count,
         u.locked_until, u.last_login_at, u.created_at
  FROM dbo.users u
  LEFT JOIN dbo.schools s ON s.id = u.school_id
`;

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role,
    schoolId: row.school_id,
    schoolName: row.school_name,
    status: row.status,
    emailVerifiedAt: iso(row.email_verified_at),
    approvedAt: iso(row.approved_at),
    createdAt: row.created_at.toISOString()
  };
}

export async function findUserByEmailNormalized(emailNormalized: string): Promise<UserRecord | null> {
  const result = await query<UserRow>(`${SELECT_USER} WHERE u.email_normalized = @email`, {
    email: emailNormalized
  });
  return result.recordset[0] ?? null;
}

export async function findUserById(id: number): Promise<UserRecord | null> {
  const result = await query<UserRow>(`${SELECT_USER} WHERE u.id = @id`, { id });
  return result.recordset[0] ?? null;
}

export interface CreateUserInput {
  email: string;
  emailNormalized: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  role: Role;
  schoolId: number | null;
  status: UserStatus;
}

export async function createUser(input: CreateUserInput): Promise<number> {
  const result = await query<{ id: number }>(
    `SET NOCOUNT ON;
DECLARE @newId TABLE (id INT);
INSERT INTO dbo.users (email, email_normalized, password_hash, first_name, last_name, role, school_id, status)
OUTPUT INSERTED.id INTO @newId (id)
VALUES (@email, @emailNormalized, @passwordHash, @firstName, @lastName, @role, @schoolId, @status);
SELECT id FROM @newId;`,
    {
      email: input.email,
      emailNormalized: input.emailNormalized,
      passwordHash: input.passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role,
      schoolId: input.schoolId,
      status: input.status
    }
  );
  const created = result.recordset[0];
  if (!created) throw new Error("createUser: no row returned");
  return created.id;
}

export async function markEmailVerified(userId: number): Promise<void> {
  await query(
    `
    UPDATE dbo.users
    SET email_verified_at = SYSUTCDATETIME(),
        status = CASE WHEN status = 'pending_email' THEN 'pending_approval' ELSE status END,
        updated_at = SYSUTCDATETIME()
    WHERE id = @id
    `,
    { id: userId }
  );
}

export async function recordLoginSuccess(userId: number): Promise<void> {
  await query(
    `UPDATE dbo.users SET failed_login_count = 0, locked_until = NULL, last_login_at = SYSUTCDATETIME() WHERE id = @id`,
    { id: userId }
  );
}

/** Increments the failure counter and locks the account after five failures. */
export async function recordLoginFailure(userId: number): Promise<void> {
  await query(
    `
    UPDATE dbo.users
    SET failed_login_count = failed_login_count + 1,
        locked_until = CASE WHEN failed_login_count + 1 >= 5 THEN DATEADD(MINUTE, 15, SYSUTCDATETIME()) ELSE locked_until END,
        updated_at = SYSUTCDATETIME()
    WHERE id = @id
    `,
    { id: userId }
  );
}

export async function setPasswordHash(userId: number, passwordHash: string): Promise<void> {
  await query(
    `UPDATE dbo.users SET password_hash = @hash, failed_login_count = 0, locked_until = NULL, updated_at = SYSUTCDATETIME() WHERE id = @id`,
    { id: userId, hash: passwordHash }
  );
}

/**
 * Changes a password and signs the user out everywhere else. The caller's own
 * refresh token (`keepRefreshTokenHash`) stays alive so this session continues;
 * when it is unknown every session is revoked.
 */
export async function changePasswordHash(
  userId: number,
  passwordHash: string,
  keepRefreshTokenHash: string | null
): Promise<void> {
  await setPasswordHash(userId, passwordHash);
  if (keepRefreshTokenHash) {
    await query(
      `UPDATE dbo.refresh_tokens SET revoked_at = SYSUTCDATETIME()
       WHERE user_id = @userId AND revoked_at IS NULL AND token_hash <> @keep`,
      { userId, keep: keepRefreshTokenHash }
    );
  } else {
    await revokeAllRefreshTokens(userId);
  }
}

export async function approveUser(
  userId: number,
  approvedBy: number | null,
  role: Role,
  schoolId: number | null
): Promise<void> {
  await query(
    `
    UPDATE dbo.users
    SET status = 'active', role = @role, school_id = @schoolId, approved_at = SYSUTCDATETIME(),
        approved_by_user_id = @approvedBy, rejected_at = NULL, rejected_by_user_id = NULL,
        rejection_reason = NULL, updated_at = SYSUTCDATETIME()
    WHERE id = @id
    `,
    { id: userId, approvedBy, role, schoolId }
  );
}

export async function rejectUser(userId: number, rejectedBy: number, reason: string | null): Promise<void> {
  await query(
    `
    UPDATE dbo.users
    SET status = 'rejected', rejected_at = SYSUTCDATETIME(), rejected_by_user_id = @rejectedBy,
        rejection_reason = @reason, updated_at = SYSUTCDATETIME()
    WHERE id = @id
    `,
    { id: userId, rejectedBy, reason }
  );
}

export async function updateUserFields(
  userId: number,
  fields: {
    role?: Role;
    schoolId?: number | null;
    status?: "active" | "disabled";
    firstName?: string;
    lastName?: string;
  }
): Promise<void> {
  const sets: string[] = [];
  const params: Record<string, string | number | null> = { id: userId };
  if (fields.role !== undefined) {
    sets.push("role = @role");
    params["role"] = fields.role;
  }
  if (fields.schoolId !== undefined) {
    sets.push("school_id = @schoolId");
    params["schoolId"] = fields.schoolId;
  }
  if (fields.status !== undefined) {
    sets.push("status = @status");
    params["status"] = fields.status;
  }
  if (fields.firstName !== undefined) {
    sets.push("first_name = @firstName");
    params["firstName"] = fields.firstName;
  }
  if (fields.lastName !== undefined) {
    sets.push("last_name = @lastName");
    params["lastName"] = fields.lastName;
  }
  if (sets.length === 0) return;
  sets.push("updated_at = SYSUTCDATETIME()");
  await query(`UPDATE dbo.users SET ${sets.join(", ")} WHERE id = @id`, params);
}

export async function listUsers(filter: {
  status?: UserStatus;
  role?: Role;
  schoolId?: number;
  search?: string;
  limit: number;
  offset: number;
}): Promise<{ rows: UserRecord[]; total: number }> {
  const where: string[] = ["1 = 1"];
  const params: Record<string, string | number> = {};
  if (filter.status) {
    where.push("u.status = @status");
    params["status"] = filter.status;
  }
  if (filter.role) {
    where.push("u.role = @role");
    params["role"] = filter.role;
  }
  if (filter.schoolId) {
    where.push("u.school_id = @schoolId");
    params["schoolId"] = filter.schoolId;
  }
  if (filter.search) {
    where.push("(u.email LIKE @search OR u.first_name LIKE @search OR u.last_name LIKE @search)");
    params["search"] = `%${filter.search}%`;
  }
  const clause = where.join(" AND ");
  const total = await query<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.users u WHERE ${clause}`, params);
  const rows = await query<UserRow>(
    `${SELECT_USER} WHERE ${clause} ORDER BY u.created_at DESC
     OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
    { ...params, offset: filter.offset, limit: filter.limit }
  );
  return { rows: rows.recordset, total: total.recordset[0]?.n ?? 0 };
}

export async function countAdmins(): Promise<number> {
  const result = await query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.users WHERE role = 'ssa_admin' AND status = 'active'`
  );
  return result.recordset[0]?.n ?? 0;
}
