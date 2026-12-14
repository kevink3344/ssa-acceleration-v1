import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Load .env from the repository root when running locally. In Azure these
// values arrive as App Service settings, so a missing file is not an error.
function loadDotEnv(): void {
  for (const candidate of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../.env")]) {
    try {
      process.loadEnvFile(candidate);
      return;
    } catch {
      // try the next location
    }
  }
}

if (process.env.NODE_ENV !== "test") {
  loadDotEnv();
}

const boolFromString = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  API_BASE_URL: z.string().url().default("http://localhost:4000"),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  SQL_SERVER: z.string().min(1).default("localhost"),
  SQL_PORT: z.coerce.number().int().positive().default(1433),
  SQL_DATABASE: z.string().min(1).default("school-ssa-data"),
  SQL_USER: z.string().default(""),
  SQL_PASSWORD: z.string().default(""),
  SQL_ENCRYPT: boolFromString.default("true"),
  SQL_TRUST_SERVER_CERTIFICATE: boolFromString.default("false"),
  SQL_CONNECTION_STRING: z.string().optional(),

  JWT_SECRET: z.string().default(""),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  SECRETS_ENCRYPTION_KEY: z.string().default(""),

  GOOGLE_FORMS_WEBHOOK_SECRET: z.string().default(""),

  STUDENT_ID_WEBHOOK_URL: z.string().default(""),
  STUDENT_ID_AUTH_HEADER: z.string().default(""),
  STUDENT_ID_AUTH_VALUE: z.string().default(""),
  STUDENT_ID_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  STUDENT_ID_SAMPLE_PAYLOAD: z.string().default('{"studentId":"4196783473"}'),

  SCHOOLS_SEED_FILE: z.string().default("docs/data/wcpss-schools.csv"),
  SCHOOLS_FEED_URL: z.string().default(""),

  BOOTSTRAP_ADMIN_EMAIL: z.string().default(""),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().default(""),

  APPLICATIONINSIGHTS_CONNECTION_STRING: z.string().default("")
});

export type Env = z.infer<typeof schema>;

/**
 * Parses process.env. Throws a readable error listing every invalid key, so a
 * misconfigured slot fails at boot rather than on the first request.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}

export const env: Env = parseEnv();

/** True when the Student ID validation endpoint is configured. */
export const studentIdValidationEnabled = env.STUDENT_ID_WEBHOOK_URL.trim().length > 0;

/**
 * Reads the school snapshot path relative to the repository root. Used by the
 * seed script so it works from `server/` or the repository root.
 */
export function resolveRepoPath(relativePath: string): string {
  for (const base of [process.cwd(), resolve(process.cwd(), "..")]) {
    const candidate = resolve(base, relativePath);
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // keep looking
    }
  }
  throw new Error(`Could not find ${relativePath} from ${process.cwd()}`);
}
