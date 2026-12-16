import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken, type AccessTokenClaims } from "../auth/crypto.js";
import { findUserById } from "../auth/users-repo.js";
import type { Role } from "../auth/schemas.js";
import { HttpError } from "./errors.js";

export interface AuthContext {
  userId: number;
  role: Role;
  schoolId: number | null;
  email: string;
  firstName: string;
  lastName: string;
  /** Present when an admin is viewing the app as this user. */
  actingAs: { adminId: number; adminEmail: string } | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function bearer(req: Request): string | null {
  const header = req.header("authorization");
  if (!header?.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim() || null;
}

/**
 * Verifies the access token and reloads the user so a disabled or
 * unapproved account loses access immediately, even with a live token.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = bearer(req);
  if (!token) {
    next(new HttpError(401, "UNAUTHENTICATED", "Sign in to continue."));
    return;
  }
  const claims: AccessTokenClaims | null = verifyAccessToken(token);
  if (!claims) {
    next(new HttpError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again."));
    return;
  }
  const user = await findUserById(Number(claims.sub));
  if (!user || user.status !== "active") {
    next(new HttpError(403, "ACCOUNT_INACTIVE", "This account is not active."));
    return;
  }
  req.auth = {
    userId: user.id,
    role: user.role,
    schoolId: user.school_id,
    email: user.email,
    firstName: user.first_name,
    lastName: user.last_name,
    actingAs: null
  };

  // "View As": an SSA staff member's token may carry an `actAs` claim that
  // makes the request behave as the target user. Only an active SSA account
  // can impersonate, only an active account can be impersonated, and only an
  // administrator may view as another administrator.
  if (claims.actAs) {
    if (user.role !== "ssa_admin" && user.role !== "ssa_staff") {
      next(new HttpError(403, "FORBIDDEN", "Only SSA staff can view as another user."));
      return;
    }
    const target = await findUserById(Number(claims.actAs.id));
    if (!target || target.status !== "active") {
      next(new HttpError(403, "ACCOUNT_INACTIVE", "The account being viewed is not active."));
      return;
    }
    if (user.role === "ssa_staff" && target.role === "ssa_admin") {
      next(new HttpError(403, "FORBIDDEN", "Only an SSA administrator can view as an administrator."));
      return;
    }
    req.auth = {
      userId: target.id,
      role: target.role,
      schoolId: target.school_id,
      email: target.email,
      firstName: target.first_name,
      lastName: target.last_name,
      actingAs: { adminId: user.id, adminEmail: user.email }
    };
  }
  next();
}

/** Role gate. `ssa_admin` is allowed everywhere unless listed explicitly. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      next(new HttpError(401, "UNAUTHENTICATED", "Sign in to continue."));
      return;
    }
    if (!roles.includes(auth.role)) {
      next(new HttpError(403, "FORBIDDEN", "You do not have access to this resource."));
      return;
    }
    next();
  };
}

/**
 * The school a request is allowed to touch. School staff are pinned to their
 * own school; SSA staff may target any school (or none, meaning "all").
 */
export function scopedSchoolId(req: Request, requested?: number | null): number | null {
  const auth = req.auth;
  if (!auth) throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
  if (auth.role === "school_staff") {
    if (requested !== undefined && requested !== null && requested !== auth.schoolId) {
      throw new HttpError(403, "OUT_OF_SCOPE", "You can only access your own school.");
    }
    return auth.schoolId;
  }
  return requested ?? null;
}

/**
 * The client IP, normalised: IPv4-mapped IPv6 addresses (::ffff:127.0.0.1,
 * which Express returns for IPv4 loopback) become plain IPv4 (127.0.0.1).
 */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  let value = ip.trim();
  // Azure App Service forwards "ip:port" in X-Forwarded-For.
  if (value.startsWith("[")) value = value.replace(/^\[([^\]]+)\]:\d+$/, "$1");
  else value = value.replace(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/, "$1");
  // Express returns IPv4-mapped IPv6 addresses (::ffff:127.0.0.1) for IPv4.
  const mapped = value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  return mapped ? mapped[1]! : value;
}

export function clientIp(req: Request): string | null {
  return normalizeIp(req.ip ?? null);
}
