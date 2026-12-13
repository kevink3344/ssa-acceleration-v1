import { createServer } from "node:http";
import { createApp } from "./app.js";
import { ensureBootstrapAdmin } from "./auth/bootstrap.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { closePool } from "./db/pool.js";

const app = createApp();
const server = createServer(app);

server.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, docs: `${env.API_BASE_URL}/api/docs` },
    "SSA API listening"
  );
});

// Create the first administrator once the database is reachable. Failure is
// logged but never blocks the server from serving requests.
ensureBootstrapAdmin().catch((err) => logger.error({ err }, "Bootstrap admin check failed"));

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down");
  server.close(async () => {
    await closePool().catch(() => undefined);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
