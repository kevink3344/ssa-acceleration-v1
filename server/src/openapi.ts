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
      },
      "/api/auth/register": {
        post: {
          tags: ["Auth"],
          summary: "School staff self-registration",
          description:
            "Creates a pending account tied to a school. A verification link is returned (no email is sent in v1).",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["firstName", "lastName", "email", "schoolId", "password"],
                  properties: {
                    firstName: { type: "string" },
                    lastName: { type: "string" },
                    email: { type: "string", format: "email" },
                    schoolId: { type: "integer" },
                    password: { type: "string", description: "12+ chars, letter, number, symbol" }
                  }
                }
              }
            }
          },
          responses: {
            "201": { description: "Account created" },
            "409": { description: "Email already in use" },
            "422": { description: "Validation failed" }
          }
        }
      },
      "/api/auth/verify-email": {
        post: {
          tags: ["Auth"],
          summary: "Confirm an email address",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", required: ["token"], properties: { token: { type: "string" } } }
              }
            }
          },
          responses: { "200": { description: "Email confirmed" }, "400": { description: "Invalid token" } }
        }
      },
      "/api/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Sign in",
          description: "Returns an access token and sets an httpOnly refresh cookie. 10 attempts per 15 minutes.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["email", "password"],
                  properties: { email: { type: "string" }, password: { type: "string" } }
                }
              }
            }
          },
          responses: {
            "200": { description: "Signed in" },
            "401": { description: "Invalid credentials" },
            "403": { description: "Email not verified, awaiting approval, rejected, or disabled" },
            "429": { description: "Too many attempts" }
          }
        }
      },
      "/api/auth/refresh": {
        post: { tags: ["Auth"], summary: "Rotate the refresh token and mint a new access token", responses: { "200": { description: "Refreshed" }, "401": { description: "No valid session" } } }
      },
      "/api/auth/logout": {
        post: { tags: ["Auth"], summary: "Sign out and revoke the refresh token", responses: { "204": { description: "Signed out" } } }
      },
      "/api/auth/me": {
        get: { tags: ["Auth"], summary: "Current user", security: [{ bearerAuth: [] }], responses: { "200": { description: "Current user" } } }
      },
      "/api/auth/forgot-password": {
        post: { tags: ["Auth"], summary: "Request a password reset", responses: { "200": { description: "Always succeeds" } } }
      },
      "/api/auth/reset-password": {
        post: { tags: ["Auth"], summary: "Set a new password with a reset token", responses: { "200": { description: "Password updated" }, "400": { description: "Invalid token" } } }
      },
      "/api/schools": {
        get: { tags: ["Schools"], summary: "Canonical school list for dropdowns", responses: { "200": { description: "Schools" } } }
      },
      "/api/windows": {
        get: {
          tags: ["Windows"],
          summary: "All school years with derived status",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Windows" } }
        },
        post: {
          tags: ["Windows"],
          summary: "Add a school year",
          security: [{ bearerAuth: [] }],
          responses: { "201": { description: "Created" }, "409": { description: "Year already exists" } }
        }
      },
      "/api/windows/{id}": {
        patch: {
          tags: ["Windows"],
          summary: "Edit a year's dates (audited)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Updated" } }
        }
      },
      "/api/windows/{id}/activate": {
        post: {
          tags: ["Windows"],
          summary: "Make this the active intake year",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Activated" } }
        }
      },
      "/api/users": {
        get: {
          tags: ["Admin"],
          summary: "Approvals queue and staff directory",
          description: "Filter with status, role, schoolId, q. Admin only.",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Users" }, "403": { description: "Not an administrator" } }
        }
      },
      "/api/users/{id}/approve": {
        post: {
          tags: ["Admin"],
          summary: "Approve a pending account",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Approved" }, "409": { description: "Not verified or already approved" } }
        }
      },
      "/api/users/{id}/reject": {
        post: {
          tags: ["Admin"],
          summary: "Reject an account request",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Rejected" } }
        }
      },
      "/api/users/{id}": {
        patch: {
          tags: ["Admin"],
          summary: "Change role, school, status, or name",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Updated" }, "409": { description: "Protected account" } }
        }
      },
      "/api/settings": {
        get: {
          tags: ["Admin"],
          summary: "Student ID integration settings",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Settings" } }
        },
        put: {
          tags: ["Admin"],
          summary: "Update integration settings",
          description: "The auth value is encrypted with AES-256-GCM before storage.",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Updated" } }
        }
      },
      "/api/settings/student-id/test": {
        post: {
          tags: ["Admin"],
          summary: "Send the sample payload to the Student ID endpoint",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Result, including status and latency" } }
        }
      },
      "/api/audit": {
        get: {
          tags: ["Admin"],
          summary: "Audit trail",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Audit entries" } }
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
