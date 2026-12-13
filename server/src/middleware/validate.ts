import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "./errors.js";

/** Validates req.body against a Zod schema, replacing it with the parsed value. */
export function validateBody<T>(schema: { parse: (v: unknown) => T }) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      req.body = schema.parse(req.body) as unknown;
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const details: Record<string, string> = {};
        for (const issue of err.issues) {
          const key = issue.path.join(".") || "(root)";
          details[key] ??= issue.message;
        }
        next(new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", details));
        return;
      }
      next(err);
    }
  };
}

export function parseIdParam(req: Request, name = "id"): number {
  const raw = req.params[name];
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, "INVALID_ID", "Invalid identifier.");
  }
  return id;
}

export function pagination(req: Request, defaultLimit = 25, maxLimit = 100): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(req.query["limit"] ?? defaultLimit) || defaultLimit, 1), maxLimit);
  const page = Math.max(Number(req.query["page"] ?? 1) || 1, 1);
  return { limit, offset: (page - 1) * limit };
}
