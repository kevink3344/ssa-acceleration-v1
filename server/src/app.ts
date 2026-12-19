import compression from "compression";
import cors from "cors";
import express, { type Express, type Response } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { errorHandler, notFoundHandler, requestId } from "./middleware/errors.js";
import { buildOpenApiDocument } from "./openapi.js";
import { auditRouter } from "./routes/audit.js";
import { authRouter } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { schoolMatchRouter } from "./routes/school-match.js";
import { schoolsRouter } from "./routes/schools.js";
import { appearanceRouter } from "./routes/appearance.js";
import { reportsRouter } from "./routes/reports.js";
import { settingsRouter } from "./routes/settings.js";
import { statsRouter } from "./routes/stats.js";
import { webhooksRouter } from "./routes/student-id-webhooks.js";
import { googleFormWebhooksRouter } from "./routes/google-form-webhooks.js";
import { featureSchemasRouter, featureValuesRouter } from "./routes/feature-storage.js";
import { pinnedSubmissionsRouter } from "./routes/pinned-submissions.js";
import { submissionsRouter } from "./routes/submissions.js";
import { usersRouter } from "./routes/users.js";
import { webhookRouter } from "./routes/webhook.js";
import { webhookEventsRouter } from "./routes/webhook-events.js";
import { notificationsRouter } from "./routes/notifications.js";
import { windowsRouter } from "./routes/windows.js";
import { exceptionWindowsRouter } from "./routes/exception-windows.js";

const here = dirname(fileURLToPath(import.meta.url));

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: false // Swagger UI needs inline scripts
    })
  );
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN.split(",").map((o) => o.trim()),
      credentials: true
    })
  );
  app.use(compression());
  app.use(
    express.json({
      limit: "256kb",
      verify: (req, _res, buf) => {
        // Keep the raw bytes for the webhook path so the Webhook Log stores
        // exactly what arrived (capped at 64 KB).
        if ((req as { originalUrl?: string }).originalUrl?.startsWith("/api/webhook/google") && buf.length <= 64 * 1024) {
          (req as { rawBody?: string }).rawBody = buf.toString("utf8");
        }
      }
    })
  );
  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      customProps: (_req, res: Response) => ({ requestId: res.locals["requestId"] })
    })
  );

  // Served at /health (probes) and /api/health (the SPA, via the dev proxy).
  app.use(healthRouter);
  app.use("/api", healthRouter);
  app.use("/api/stats", statsRouter);

  app.use("/api/auth", authRouter);
  app.use("/api/schools", schoolsRouter);
  app.use("/api/school-match", schoolMatchRouter);
  app.use("/api/windows/exceptions", exceptionWindowsRouter);
  app.use("/api/windows", windowsRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/settings/student-id-webhooks", webhooksRouter);
  app.use("/api/google-form-webhooks", googleFormWebhooksRouter);
  app.use("/api/feature-schemas", featureSchemasRouter);
  app.use("/api/feature-values", featureValuesRouter);
  app.use("/api/pinned-submissions", pinnedSubmissionsRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api/appearance", appearanceRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/audit", auditRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/submissions", submissionsRouter);
  app.use("/api/webhook/events", webhookEventsRouter);
  app.use("/api/webhook", webhookRouter);

  const spec = buildOpenApiDocument();
  app.get("/api/openapi.json", (_req, res) => res.json(spec));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(spec));

  // In production the built SPA is served by the same app.
  if (env.NODE_ENV === "production") {
    const clientDist = resolve(here, "../../client/dist");
    app.use(express.static(clientDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(resolve(clientDist, "index.html")));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
