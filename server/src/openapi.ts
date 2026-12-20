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
                    password: { type: "string", description: "8+ chars, letter, number, symbol" }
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
      "/api/auth/view-as": {
        post: {
          tags: ["Auth"],
          summary: "View the app as another user (SSA staff)",
          description:
            "Mints an access token whose effective identity is the target user. Only active accounts can be viewed as; SSA staff cannot view as an administrator.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", required: ["userId"], properties: { userId: { type: "integer" } } }
              }
            }
          },
          responses: {
            "200": { description: "Access token acting as the target user" },
            "403": { description: "Not SSA staff, or trying to view as an administrator" },
            "404": { description: "User not found" },
            "409": { description: "Target account is not active" }
          }
        }
      },
      "/api/auth/forgot-password": {
        post: { tags: ["Auth"], summary: "Request a password reset", responses: { "200": { description: "Always succeeds" } } }
      },
      "/api/auth/reset-password": {
        post: { tags: ["Auth"], summary: "Set a new password with a reset token", responses: { "200": { description: "Password updated" }, "400": { description: "Invalid token" } } }
      },
      "/api/auth/change-password": {
        post: {
          tags: ["Auth"],
          summary: "Change your own password",
          description:
            "Requires the current password. Signs out every other session; the caller's session stays signed in.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["currentPassword", "newPassword"],
                  properties: {
                    currentPassword: { type: "string" },
                    newPassword: { type: "string", description: "8+ chars, letter, number, symbol" }
                  }
                }
              }
            }
          },
          responses: {
            "200": { description: "Password updated" },
            "401": { description: "Not signed in" },
            "403": { description: "Viewing as another user" },
            "422": { description: "Current password incorrect, or new password invalid/unchanged" }
          }
        }
      },
      "/api/reports/summary": {
        get: {
          tags: ["Reports"],
          summary: "KPI tiles and outcome counts (school-scoped)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Summary" } }
        }
      },
      "/api/reports/by-calendar": {
        get: {
          tags: ["Reports"],
          summary: "Requests split by calendar type",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Calendar type counts" } }
        }
      },
      "/api/reports/by-week": {
        get: {
          tags: ["Reports"],
          summary: "Requests per week, split Math vs ELA",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Weekly counts" } }
        }
      },
      "/api/reports/by-school": {
        get: {
          tags: ["Reports"],
          summary: "Top schools by request count",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "School counts" } }
        }
      },
      "/api/appearance/login-panel": {
        get: {
          tags: ["Admin"],
          summary: "Login-screen panel presets and the chosen one (public)",
          responses: { "200": { description: "Presets and current panelId" } }
        },
        put: {
          tags: ["Admin"],
          summary: "Choose the login-screen panel (admin)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Saved" }, "422": { description: "Unknown panel id" } }
        }
      },
      "/api/appearance/platform-badge": {
        get: {
          tags: ["Admin"],
          summary: "Platform badge rules (public)",
          responses: { "200": { description: "Rules: title and URL substrings" } }
        },
        put: {
          tags: ["Admin"],
          summary: "Replace the platform badge rules (admin)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Saved" }, "422": { description: "Invalid rules" } }
        }
      },
      "/api/stats": {
        get: {
          tags: ["System"],
          summary: "Public counts for the sign-in screen (active schools, total submissions)",
          responses: { "200": { description: "Counts" } }
        }
      },
      "/api/school-match/reviews": {
        get: {
          tags: ["Schools"],
          summary: "School match review queue",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["pending", "resolved", "ignored"] } }],
          responses: { "200": { description: "Reviews" } }
        }
      },
      "/api/school-match/reviews/{id}/resolve": {
        post: {
          tags: ["Schools"],
          summary: "Confirm a school match",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Resolved" } }
        }
      },
      "/api/school-match/reviews/{id}/ignore": {
        post: {
          tags: ["Schools"],
          summary: "Ignore a school match review",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Ignored" } }
        }
      },
      "/api/school-match/preview": {
        post: {
          tags: ["Schools"],
          summary: "Preview how a school name resolves",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Match preview" } }
        }
      },
      "/api/school-match/aliases": {
        get: {
          tags: ["Schools"],
          summary: "Learned school aliases",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Aliases" } }
        }
      },
      "/api/school-match/requeue-unresolved": {
        post: {
          tags: ["Schools"],
          summary: "Re-queue submissions with no matched school",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Queued" } }
        }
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
      "/api/windows/exceptions": {
        get: {
          tags: ["Windows"],
          summary: "List exception windows (SSA staff)",
          description: "Exception windows apply to every school (e.g. student transfers).",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "schoolYear", in: "query", schema: { type: "string" } }],
          responses: { "200": { description: "Exception windows" } }
        },
        post: {
          tags: ["Windows"],
          summary: "Create an exception window (SSA staff)",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name", "schoolYear", "opensAt", "closesAt"],
                  properties: {
                    name: { type: "string" },
                    schoolYear: { type: "string" },
                    opensAt: { type: "string", format: "date-time" },
                    closesAt: { type: "string", format: "date-time" },
                    notes: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "201": { description: "Created" }, "422": { description: "Validation failed" } }
        }
      },
      "/api/windows/exceptions/{id}": {
        patch: {
          tags: ["Windows"],
          summary: "Edit an exception window (SSA staff)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Updated" }, "404": { description: "Not found" } }
        }
      },
      "/api/users": {
        get: {
          tags: ["Admin"],
          summary: "Approvals queue and staff directory",
          description: "Filter with status, role, schoolId, q. Admin only.",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Users" }, "403": { description: "Not an administrator" } }
        },
        post: {
          tags: ["Admin"],
          summary: "Create an active account directly",
          description:
            "Admin-created accounts skip self-registration: the email is treated as confirmed and the account is active immediately. School staff require a schoolId; SSA staff must not have one.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["firstName", "lastName", "email", "role", "password"],
                  properties: {
                    firstName: { type: "string" },
                    lastName: { type: "string" },
                    email: { type: "string", format: "email" },
                    role: { type: "string", enum: ["ssa_admin", "ssa_staff", "school_staff"] },
                    schoolId: { type: "integer", nullable: true },
                    password: { type: "string", minLength: 8 }
                  }
                }
              }
            }
          },
          responses: {
            "201": { description: "Created" },
            "409": { description: "Email already in use" },
            "422": { description: "Validation failed" }
          }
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
      "/api/users/{id}/reset-password": {
        post: {
          tags: ["Admin"],
          summary: "Reset a user's password (SSA staff)",
          description:
            "Sets a new password for any account and signs that user out everywhere. SSA staff and administrators only.",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["password"],
                  properties: {
                    password: { type: "string", minLength: 8, description: "8+ chars, letter, number, symbol" }
                  }
                }
              }
            }
          },
          responses: {
            "200": { description: "Password reset" },
            "404": { description: "User not found" },
            "422": { description: "Validation failed" }
          }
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
          summary: "Student ID integration settings and registration auto-approve",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Settings" } }
        },
        put: {
          tags: ["Admin"],
          summary: "Update integration settings and registration auto-approve",
          description:
            "The auth value is encrypted with AES-256-GCM before storage. autoApproveRegistrations toggles auto-approval of new school staff registrations at email verification; autoApproveUntil (ISO timestamp or null) optionally ends it.",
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
      },
      "/api/submissions": {
        get: {
          tags: ["Submissions"],
          summary: "List SSA requests",
          description:
            "School staff see only their own school's requests. SSA staff see every school and may filter by schoolId.",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "schoolYear", in: "query", schema: { type: "string" }, example: "2026-2027" },
            { name: "schoolId", in: "query", schema: { type: "integer" } },
            { name: "requestArea", in: "query", schema: { type: "string", enum: ["Math", "ELA"] } },
            { name: "calendarType", in: "query", schema: { type: "string" } },
            { name: "grade", in: "query", schema: { type: "string" } },
            { name: "windowStatus", in: "query", schema: { type: "string", enum: ["within", "outside"] } },
            {
              name: "flagged",
              in: "query",
              schema: { type: "string", enum: ["true", "needs-review"] },
              description: "true = any flagged row; needs-review = flagged and not yet reviewed"
            },
            { name: "reviewed", in: "query", schema: { type: "boolean" }, description: "Filter by reviewed acknowledgment" },
            { name: "duplicates", in: "query", schema: { type: "boolean" } },
            { name: "qualified", in: "query", schema: { type: "string", enum: ["yes", "no", "pending"] } },
            { name: "q", in: "query", schema: { type: "string" }, description: "Search name, student ID, parent, email, or public ID" },
            { name: "sort", in: "query", schema: { type: "string", enum: ["received", "student", "school"] } },
            { name: "dir", in: "query", schema: { type: "string", enum: ["asc", "desc"] } },
            { name: "page", in: "query", schema: { type: "integer", default: 1 } },
            { name: "limit", in: "query", schema: { type: "integer", default: 25, maximum: 100 } }
          ],
          responses: {
            "200": { description: "Page of submissions with total count" },
            "401": { description: "Not signed in" }
          }
        },
        post: {
          tags: ["Submissions"],
          summary: "Add a submission manually",
          description: "SSA staff may add for any school; school staff only for their own school.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: [
                    "schoolId",
                    "schoolYear",
                    "calendarType",
                    "studentFirstName",
                    "studentLastName",
                    "studentId",
                    "parentName",
                    "email",
                    "requestArea"
                  ],
                  properties: {
                    schoolId: { type: "integer" },
                    schoolYear: { type: "string", example: "2026-2027" },
                    calendarType: { type: "string" },
                    schoolLevel: { type: "string" },
                    studentFirstName: { type: "string" },
                    studentLastName: { type: "string" },
                    studentGradeLevel: { type: "string" },
                    studentId: { type: "string" },
                    parentName: { type: "string" },
                    email: { type: "string", format: "email" },
                    requestArea: { type: "string", enum: ["Math", "ELA"] },
                    homeroomTeacher: { type: "string" }
                  }
                }
              }
            }
          },
          responses: {
            "201": { description: "Created" },
            "403": { description: "School staff may only add for their own school" },
            "422": { description: "Validation failed" }
          }
        }
      },
      "/api/submissions/share-recipients": {
        get: {
          tags: ["Submissions"],
          summary: "Staff the caller may share a submission with",
          description:
            "School staff may share with active users at their own school plus SSA admins and SSA staff. SSA staff and admins may share with anyone active in the system.",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "q", in: "query", schema: { type: "string" }, description: "Search name or email" }],
          responses: { "200": { description: "Allowed recipients" }, "401": { description: "Not signed in" } }
        }
      },
      "/api/submissions/{id}/share": {
        post: {
          tags: ["Submissions"],
          summary: "Share a submission with other staff as an in-app notification",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["recipientIds"],
                  properties: {
                    recipientIds: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: 50 },
                    note: { type: "string", maxLength: 500 }
                  }
                }
              }
            }
          },
          responses: {
            "201": { description: "Shared; one notification per recipient" },
            "403": { description: "A recipient is outside the caller's sharing scope" },
            "404": { description: "Submission not found" },
            "422": { description: "Validation failed" }
          }
        }
      },
      "/api/submissions/recycle-bin": {
        get: {
          tags: ["Submissions"],
          summary: "Deleted submissions in the Recycle Bin (SSA staff and admins only)",
          description:
            "Lists submissions with deleted_at set, newest deletion first. School staff receive 403. Supports schoolYear, schoolId, requestArea, q, page, and limit.",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "schoolYear", in: "query", schema: { type: "string" }, example: "2026-2027" },
            { name: "schoolId", in: "query", schema: { type: "integer" } },
            { name: "requestArea", in: "query", schema: { type: "string", enum: ["Math", "ELA"] } },
            { name: "q", in: "query", schema: { type: "string" }, description: "Search name, student ID, parent, email, or public ID" },
            { name: "page", in: "query", schema: { type: "integer", default: 1 } },
            { name: "limit", in: "query", schema: { type: "integer", default: 25, maximum: 100 } }
          ],
          responses: {
            "200": { description: "Page of deleted submissions with total count" },
            "403": { description: "SSA staff and admins only" }
          }
        }
      },
      "/api/submissions/summary": {
        get: {
          tags: ["Submissions"],
          summary: "Counts for the dashboard tiles",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "schoolYear", in: "query", schema: { type: "string" } }],
          responses: { "200": { description: "Total, qualified, awaiting, flagged (unreviewed), reviewed, duplicates" } }
        }
      },
      "/api/submissions/years": {
        get: {
          tags: ["Submissions"],
          summary: "School years that have submissions",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Distinct school years" } }
        }
      },
      "/api/submissions/export.pdf": {
        get: {
          tags: ["Submissions"],
          summary: "Export the filtered submissions grid as a PDF (landscape)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "PDF document" } }
        }
      },
      "/api/submissions/{id}/export.pdf": {
        get: {
          tags: ["Submissions"],
          summary: "Export one submission as a one-page PDF record sheet",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "PDF document" } }
        }
      },
      "/api/audit/export.csv": {
        get: {
          tags: ["Admin"],
          summary: "Export the filtered audit trail as CSV",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "CSV file" } }
        }
      },
      "/api/submissions/export.csv": {
        get: {
          tags: ["Submissions"],
          summary: "Export the filtered list as CSV (UTF-8 with BOM)",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "schoolYear", in: "query", schema: { type: "string" } },
            { name: "schoolId", in: "query", schema: { type: "integer" } },
            { name: "requestArea", in: "query", schema: { type: "string" } },
            { name: "calendarType", in: "query", schema: { type: "string" } },
            { name: "grade", in: "query", schema: { type: "string" } },
            { name: "qualified", in: "query", schema: { type: "string" } },
            { name: "flagged", in: "query", schema: { type: "string", enum: ["true", "needs-review"] } },
            { name: "reviewed", in: "query", schema: { type: "boolean" } },
            { name: "q", in: "query", schema: { type: "string" } }
          ],
          responses: { "200": { description: "CSV file", content: { "text/csv": {} } } }
        }
      },
      "/api/submissions/{id}": {
        get: {
          tags: ["Submissions"],
          summary: "One submission with its comments",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: {
            "200": { description: "Submission and comments" },
            "403": { description: "Outside the caller's school" },
            "404": { description: "Not found" }
          }
        },
        patch: {
          tags: ["Submissions"],
          summary: "Update review fields (and, for SSA staff, the submission details)",
          description:
            "Requires the current rowVersion; a stale version returns 409. School staff may change score, scoreNote, qualified, parentPermission, ssaFolder, currentPlacement, additionalInformation, and reviewed. Changing studentId resets verification and re-runs the Student ID check; changing receivedAt re-evaluates the submission window; changing studentId or requestArea recomputes the duplicate flag. Changing the flag reason (window, school match, or duplicate) clears the reviewed acknowledgment.",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["rowVersion"],
                  properties: {
                    rowVersion: { type: "string" },
                    score: { type: "number", minimum: 0, maximum: 100, nullable: true },
                    scoreNote: { type: "string", maxLength: 500, nullable: true },
                    qualified: { type: "string", enum: ["yes", "no"], nullable: true },
                    parentPermission: { type: "string", enum: ["yes", "no"], nullable: true },
                    ssaFolder: { type: "string", enum: ["yes", "no"], nullable: true },
                    currentPlacement: { type: "string", nullable: true },
                    additionalInformation: { type: "string", nullable: true },
                    reviewed: { type: "boolean", description: "Mark the flagged record reviewed (true) or not reviewed (false)" },
                    studentFirstName: { type: "string" },
                    studentLastName: { type: "string" },
                    studentGradeLevel: { type: "string", nullable: true },
                    studentId: { type: "string" },
                    parentName: { type: "string" },
                    email: { type: "string", format: "email" },
                    requestArea: { type: "string", enum: ["Math", "ELA"] },
                    homeroomTeacher: { type: "string", nullable: true },
                    calendarType: { type: "string" },
                    schoolId: { type: "integer", nullable: true },
                    receivedAt: { type: "string", format: "date-time" }
                  }
                }
              }
            }
          },
          responses: {
            "200": { description: "Updated submission" },
            "403": { description: "Outside the caller's school" },
            "409": { description: "Someone else changed this record (rowVersion mismatch)" },
            "422": { description: "Validation failed" }
          }
        },
        delete: {
          tags: ["Submissions"],
          summary: "Move a submission to the Recycle Bin (soft delete)",
          description:
            "Sets deleted_at so the record disappears from the grid, summary, reports, and duplicate detection. SSA staff may delete any record; school staff only their own school's records. Restorable by SSA staff.",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { reason: { type: "string", maxLength: 300 } }
                }
              }
            }
          },
          responses: {
            "204": { description: "Moved to the Recycle Bin" },
            "403": { description: "Outside the caller's school" },
            "404": { description: "Not found" },
            "422": { description: "Validation failed" }
          }
        }
      },
      "/api/submissions/{id}/attachments": {
        get: {
          tags: ["Submissions"],
          summary: "List a submission's PDF attachments (metadata only)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Attachments" }, "403": { description: "Outside the caller's school" } }
        },
        post: {
          tags: ["Submissions"],
          summary: "Upload a PDF attachment (one file per request)",
          description:
            "Send the raw PDF bytes with Content-Type: application/pdf (max 20 MB). The file name is taken from ?name=. School staff may only attach to their own school's submissions.",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" } },
            { name: "name", in: "query", schema: { type: "string" }, description: "Original file name (e.g. report.pdf)" }
          ],
          requestBody: {
            required: true,
            content: { "application/pdf": { schema: { type: "string", format: "binary" } } }
          },
          responses: {
            "201": { description: "Uploaded" },
            "403": { description: "Outside the caller's school" },
            "422": { description: "Not a PDF, empty, or too large" }
          }
        }
      },
      "/api/submissions/{id}/attachments/{attachmentId}": {
        get: {
          tags: ["Submissions"],
          summary: "View or download an attachment PDF",
          description: "Returns the PDF inline for viewing; add ?download=1 to force a download.",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" } },
            { name: "attachmentId", in: "path", required: true, schema: { type: "integer" } }
          ],
          responses: { "200": { description: "PDF bytes" }, "404": { description: "Not found" } }
        },
        delete: {
          tags: ["Submissions"],
          summary: "Move an attachment to the Recycle Bin",
          description: "School staff may delete only attachments they uploaded; SSA staff may delete any.",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" } },
            { name: "attachmentId", in: "path", required: true, schema: { type: "integer" } }
          ],
          responses: { "204": { description: "Moved to the Recycle Bin" }, "403": { description: "Not the uploader" } }
        }
      },
      "/api/submissions/{id}/attachments/{attachmentId}/restore": {
        post: {
          tags: ["Submissions"],
          summary: "Restore a deleted attachment (SSA staff)",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" } },
            { name: "attachmentId", in: "path", required: true, schema: { type: "integer" } }
          ],
          responses: { "200": { description: "Restored" } }
        }
      },
      "/api/submissions/{id}/attachments/{attachmentId}/permanent": {
        delete: {
          tags: ["Submissions"],
          summary: "Permanently delete a deleted attachment (SSA staff)",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" } },
            { name: "attachmentId", in: "path", required: true, schema: { type: "integer" } }
          ],
          responses: { "204": { description: "Purged" } }
        }
      },
      "/api/submissions/recycle-bin/attachments": {
        get: {
          tags: ["Submissions"],
          summary: "Deleted attachments in the Recycle Bin (SSA staff)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Deleted attachments" } }
        }
      },
      "/api/submissions/{id}/restore": {
        post: {
          tags: ["Submissions"],
          summary: "Restore a submission from the Recycle Bin (SSA staff and admins only)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: {
            "200": { description: "Restored submission" },
            "403": { description: "SSA staff and admins only" },
            "404": { description: "Not in the Recycle Bin" }
          }
        }
      },
      "/api/submissions/{id}/permanent": {
        delete: {
          tags: ["Submissions"],
          summary: "Permanently delete a submission from the Recycle Bin (SSA staff and admins only)",
          description:
            "The record must already be in the Recycle Bin. Removes its comments and Student ID checks, then the submission. Irreversible; an audit entry records what was purged.",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: {
            "204": { description: "Permanently deleted" },
            "403": { description: "SSA staff and admins only" },
            "404": { description: "Not in the Recycle Bin" }
          }
        }
      },
      "/api/submissions/{id}/comments": {
        post: {
          tags: ["Submissions"],
          summary: "Add a comment",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", required: ["body"], properties: { body: { type: "string", maxLength: 2000 } } }
              }
            }
          },
          responses: { "201": { description: "Comment added" }, "422": { description: "Validation failed" } }
        }
      },
      "/api/submissions/{id}/verify-student-id": {
        post: {
          tags: ["Submissions"],
          summary: "Re-run Student ID validation against the active webhooks (returns assumed when none are active)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Validation result" } }
        }
      },
      "/api/submissions/{id}/checks": {
        get: {
          tags: ["Submissions"],
          summary: "Per-webhook Student ID validation attempts",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Validation checks, newest first" } }
        }
      },
      "/api/webhook/google/status": {
        get: {
          tags: ["Webhook"],
          summary: "Whether a form should be open now (from the active submission window)",
          parameters: [
            { name: "form_key", in: "query", required: true, schema: { type: "string" } },
            { name: "x-webhook-secret", in: "header", required: true, schema: { type: "string" } }
          ],
          responses: { "200": { description: "Form open state" }, "401": { description: "Invalid secret" }, "404": { description: "Unknown form_key" } }
        }
      },
      "/api/webhook/google/test": {
        post: {
          tags: ["Admin"],
          summary: "Send a sample webhook submission through the intake path",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: {
                    name: { type: "string" },
                    form_key: { type: "string" },
                    student_id: { type: "string" },
                    school_id: { type: "integer" }
                  }
                }
              }
            }
          },
          responses: { "201": { description: "Test submission accepted" }, "422": { description: "Validation failed" } }
        }
      },
      "/api/google-form-webhooks": {
        get: {
          tags: ["Admin"],
          summary: "List registered Google Form webhooks",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Google Form webhooks" } }
        },
        post: {
          tags: ["Admin"],
          summary: "Register a Google Form webhook",
          security: [{ bearerAuth: [] }],
          responses: { "201": { description: "Created" }, "409": { description: "Form key already registered" } }
        }
      },
      "/api/google-form-webhooks/{id}": {
        patch: {
          tags: ["Admin"],
          summary: "Update a Google Form webhook (name, base URL, active)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Updated" }, "404": { description: "Not found" } }
        },
        delete: {
          tags: ["Admin"],
          summary: "Delete a Google Form webhook",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "204": { description: "Deleted" }, "404": { description: "Not found" } }
        }
      },
      "/api/feature-schemas": {
        get: {
          tags: ["Admin"],
          summary: "List registered feature schemas (SSA admin)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Feature schemas" } }
        },
        post: {
          tags: ["Admin"],
          summary: "Register a feature schema (SSA admin)",
          security: [{ bearerAuth: [] }],
          responses: { "201": { description: "Created" }, "409": { description: "Feature key already exists" } }
        }
      },
      "/api/feature-schemas/{featureKey}": {
        get: {
          tags: ["Admin"],
          summary: "One feature schema",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "featureKey", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Feature schema" }, "404": { description: "Not found" } }
        },
        patch: {
          tags: ["Admin"],
          summary: "Edit a feature schema (never the key)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "featureKey", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Updated" }, "404": { description: "Not found" } }
        },
        delete: {
          tags: ["Admin"],
          summary: "405 — deactivate the schema instead",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "featureKey", in: "path", required: true, schema: { type: "string" } }],
          responses: { "405": { description: "Schemas are never deleted" } }
        }
      },
      "/api/feature-values/{featureKey}": {
        get: {
          tags: ["Admin"],
          summary: "The caller's live feature records",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "featureKey", in: "path", required: true, schema: { type: "string" } },
            { name: "scopeKey", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer" } }
          ],
          responses: { "200": { description: "Feature values" }, "404": { description: "Unknown or inactive feature" } }
        },
        post: {
          tags: ["Admin"],
          summary: "Upsert one feature record (validated against its schema)",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "featureKey", in: "path", required: true, schema: { type: "string" } }],
          responses: { "201": { description: "Saved" }, "422": { description: "Validation failed" } }
        },
        delete: {
          tags: ["Admin"],
          summary: "Clear all of the caller's records for a feature",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "featureKey", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Cleared" } }
        }
      },
      "/api/feature-values/{featureKey}/{id}": {
        patch: {
          tags: ["Admin"],
          summary: "Update one of the caller's feature records",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "featureKey", in: "path", required: true, schema: { type: "string" } },
            { name: "id", in: "path", required: true, schema: { type: "string" } }
          ],
          responses: { "200": { description: "Updated" }, "404": { description: "Not found" } }
        },
        delete: {
          tags: ["Admin"],
          summary: "Delete one of the caller's feature records",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "featureKey", in: "path", required: true, schema: { type: "string" } },
            { name: "id", in: "path", required: true, schema: { type: "string" } }
          ],
          responses: { "204": { description: "Deleted" }, "404": { description: "Not found" } }
        }
      },
      "/api/webhook/events": {
        get: {
          tags: ["Admin"],
          summary: "List inbound webhook attempts (newest first)",
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["succeeded", "failed"] } },
            { name: "form_id", in: "query", schema: { type: "integer" } },
            { name: "from", in: "query", schema: { type: "string", format: "date-time" } },
            { name: "to", in: "query", schema: { type: "string", format: "date-time" } },
            { name: "limit", in: "query", schema: { type: "integer" } },
            { name: "offset", in: "query", schema: { type: "integer" } }
          ],
          responses: { "200": { description: "Webhook events" } }
        }
      },
      "/api/webhook/events/replay": {
        post: {
          tags: ["Admin"],
          summary: "Replay several failed webhook events",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "Replay results" } }
        }
      },
      "/api/webhook/events/{id}": {
        get: {
          tags: ["Admin"],
          summary: "Get one webhook event including its raw payload",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Webhook event" } }
        }
      },
      "/api/webhook/events/{id}/replay": {
        post: {
          tags: ["Admin"],
          summary: "Replay one failed webhook event",
          security: [{ bearerAuth: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "New event row" } }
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
