import { audit } from "../auth/audit.js";
import { hashPassword } from "../auth/crypto.js";
import { countAdmins, createUser, findUserByEmailNormalized } from "../auth/users-repo.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

/**
 * Creates the bootstrap SSA administrator on first boot when no active admin
 * exists and BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD are set.
 * Idempotent: does nothing once an admin exists.
 */
export async function ensureBootstrapAdmin(): Promise<void> {
  const email = env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
  const password = env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !password) return;

  const admins = await countAdmins();
  if (admins > 0) return;

  const existing = await findUserByEmailNormalized(email);
  if (existing) {
    logger.warn({ email }, "Bootstrap admin email already exists but is not an active admin; skipping");
    return;
  }

  const id = await createUser({
    email,
    emailNormalized: email,
    passwordHash: await hashPassword(password),
    firstName: "SSA",
    lastName: "Administrator",
    role: "ssa_admin",
    schoolId: null,
    status: "active"
  });
  await audit(
    {
      actorUserId: null,
      actorLabel: "system",
      action: "user.bootstrap_admin_created",
      entityType: "user",
      entityId: id,
      after: { email, role: "ssa_admin" }
    },
    (err) => logger.error({ err }, "Audit write failed for bootstrap admin")
  );
  logger.info({ email, id }, "Bootstrap SSA administrator created");
}
