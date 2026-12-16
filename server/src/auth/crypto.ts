import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { env } from "../config/env.js";

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Single-use tokens (email verification, password reset, refresh)
// The raw token is returned to the caller once; only its SHA-256 is stored.
// ---------------------------------------------------------------------------

export function generateToken(bytes = 32): { raw: string; hash: string } {
  const raw = randomBytes(bytes).toString("base64url");
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/** Constant-time comparison for shared secrets (webhook header, etc.). */
export function secretsMatch(expected: string, provided: string | undefined): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// JWT access tokens
// ---------------------------------------------------------------------------

export interface AccessTokenClaims {
  sub: string;
  role: string;
  schoolId: number | null;
  email: string;
  /** Set when an admin is viewing the app as another user. */
  actAs?: { id: number; email: string; role: string; schoolId: number | null };
}

export function signAccessToken(claims: AccessTokenClaims): string {
  if (!env.JWT_SECRET) throw new Error("JWT_SECRET is not configured");
  return jwt.sign(claims, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: `${env.JWT_ACCESS_TTL_MINUTES}m`,
    issuer: "ssa-acceleration",
    audience: "ssa-web"
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims | null {
  if (!env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "ssa-acceleration",
      audience: "ssa-web"
    }) as JwtPayload & Partial<AccessTokenClaims>;
    if (!decoded.sub || !decoded.role) return null;
    const actAs = (decoded as { actAs?: AccessTokenClaims["actAs"] }).actAs;
    return {
      sub: decoded.sub,
      role: decoded.role,
      schoolId: decoded.schoolId ?? null,
      email: decoded.email ?? "",
      ...(actAs ? { actAs } : {})
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Editable secrets (Student ID auth value) — AES-256-GCM
// ---------------------------------------------------------------------------

function encryptionKey(): Buffer {
  if (!env.SECRETS_ENCRYPTION_KEY) throw new Error("SECRETS_ENCRYPTION_KEY is not configured");
  const key = Buffer.from(env.SECRETS_ENCRYPTION_KEY, "base64");
  if (key.length !== 32) throw new Error("SECRETS_ENCRYPTION_KEY must be 32 bytes (base64)");
  return key;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptSecret(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(".");
  if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted secret");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}
