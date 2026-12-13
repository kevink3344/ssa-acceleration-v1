import { z } from "zod";
import { Router } from "express";
import { checkDatabase } from "../db/pool.js";

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  uptimeSeconds: z.number(),
  version: z.string(),
  database: z.enum(["up", "down", "not_configured"])
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const healthRouter: Router = Router();

const startedAt = Date.now();

healthRouter.get("/health", async (_req, res) => {
  const database = await checkDatabase();
  const body: HealthResponse = {
    status: database === "down" ? "degraded" : "ok",
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    version: process.env.npm_package_version ?? "0.1.0",
    database
  };
  res.status(body.status === "ok" ? 200 : 503).json(body);
});

