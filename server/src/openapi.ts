import { env } from "./config/env.js";

/**
 * OpenAPI description. Routes are added here as they are built; Swagger UI at
 * /api/docs is generated from this object, so the spec is always the source of
 * truth for what the API accepts.
 */
export function buildOpenApiDocument() {
  return {
    openapi: "3.0.3",
    info: {
      title: "SSA Acceleration API",
      version: "0.1.0",
      description:
        "Single Subject Acceleration request intake and review for Wake County Public Schools."
    },
    servers: [{ url: env.API_BASE_URL }],
    tags: [
      { name: "System", description: "Health and diagnostics" },
      { name: "Auth", description: "Staff sign-in, registration, and approval" },
      { name: "Submissions", description: "SSA requests" },
      { name: "Schools", description: "Canonical WCPSS school list and matching" },
      { name: "Windows", description: "Per-year submission windows" },
      { name: "Reports", description: "Dashboards and aggregates" },
      { name: "Admin", description: "Settings, approvals, webhook log, audit" },
      { name: "Webhook", description: "Google Forms intake" }
    ],
    paths: {
      "/api/health": {
        get: {
          tags: ["System"],
          summary: "Liveness and readiness",
          responses: {
            "200": { description: "Service healthy" },
            "503": { description: "Service degraded (database unreachable)" }
          }
        }
      }
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" }
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" }
              }
            }
          }
        }
      }
    }
  };
}
