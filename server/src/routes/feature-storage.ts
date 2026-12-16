import { Router } from "express";
import { z } from "zod";
import { audit } from "../auth/audit.js";
import { logger } from "../config/logger.js";
import {
  FeatureStorageNotReadyError,
  createSchema,
  deleteValue,
  getSchemaByKey,
  getValue,
  listSchemas,
  updateSchema,
  updateValue
} from "../db/feature-storage.js";
import { clientIp, requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errors.js";
import { validateBody } from "../middleware/validate.js";
import {
  validateFeatureData,
  validateFeatureDefinition,
  type FeatureDefinition,
  type FeatureSchema,
  type FeatureSchemaInput
} from "../services/feature-schema.js";
import { clearFeatureValues, listFeatureValues, upsertFeatureValue } from "../services/feature-values.js";

export const featureSchemasRouter: Router = Router();
export const featureValuesRouter: Router = Router();

// ---------------------------------------------------------------------------
// Schema routes — admin only
// ---------------------------------------------------------------------------

const fieldSchema = z.object({
  key: z.string().trim().min(1).max(64),
  type: z.enum(["string", "integer", "number", "boolean", "json", "enum", "datetime"]),
  required: z.boolean().optional(),
  nullable: z.boolean().optional(),
  default: z.unknown().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  pattern: z.string().max(200).optional(),
  values: z.array(z.string()).optional()
});

const definitionSchema = z.object({
  fields: z.array(fieldSchema).min(1),
  uniqueBy: z.array(z.string()).optional(),
  maxPerOwner: z.number().int().positive().optional(),
  scope: z.object({ key: z.string(), label: z.string() }).optional()
});

const createSchemaBody = z.object({
  featureKey: z.string().trim().regex(/^[a-z][a-z0-9_]{1,63}$/, "Use lower_snake_case, e.g. recent_searches"),
  name: z.string().trim().min(1).max(128),
  description: z.string().trim().max(255).nullable().optional(),
  version: z.number().int().positive().optional(),
  definition: definitionSchema
});

const updateSchemaBody = z
  .object({
    name: z.string().trim().min(1).max(128).optional(),
    description: z.string().trim().max(255).nullable().optional(),
    version: z.number().int().positive().optional(),
    definition: definitionSchema.optional(),
    isActive: z.boolean().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

function definitionIssues(definition: FeatureDefinition): Record<string, string> {
  const details: Record<string, string> = {};
  for (const issue of validateFeatureDefinition(definition)) details[issue.path] ??= issue.message;
  return details;
}

function handleStorageError(err: unknown, next: (err: unknown) => void): void {
  if (err instanceof FeatureStorageNotReadyError) {
    next(new HttpError(503, "FEATURE_STORAGE_NOT_READY", "Feature storage is not ready yet."));
    return;
  }
  next(err);
}

featureSchemasRouter.use(requireAuth, requireRole("ssa_admin"));

// GET /api/feature-schemas — list registered schemas
featureSchemasRouter.get("/", async (_req, res, next) => {
  try {
    res.json({ schemas: await listSchemas() });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// GET /api/feature-schemas/:featureKey — one schema, or 404
featureSchemasRouter.get("/:featureKey", async (req, res, next) => {
  try {
    const schema = await getSchemaByKey(String(req.params["featureKey"]));
    if (!schema) throw new HttpError(404, "NOT_FOUND", "Feature schema not found.");
    res.json({ schema });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// POST /api/feature-schemas — register a schema (409 if the key exists)
featureSchemasRouter.post("/", validateBody(createSchemaBody), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createSchemaBody>;
    const issues = definitionIssues(body.definition as FeatureDefinition);
    if (Object.keys(issues).length > 0) {
      throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", issues);
    }
    const existing = await getSchemaByKey(body.featureKey);
    if (existing) {
      throw new HttpError(409, "FEATURE_KEY_IN_USE", "A schema with that feature key already exists.");
    }
    const input: FeatureSchemaInput = {
      featureKey: body.featureKey,
      name: body.name,
      description: body.description ?? null,
      version: body.version ?? 1,
      definition: body.definition as FeatureDefinition
    };
    const schema = await createSchema(input, req.auth!.email);
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "feature_schema.created",
        entityType: "feature_schema",
        entityId: schema.id,
        after: { featureKey: schema.featureKey, name: schema.name, version: schema.version },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for feature schema create")
    );
    res.status(201).json({ schema });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// PATCH /api/feature-schemas/:featureKey — edit the shape (never the key)
featureSchemasRouter.patch("/:featureKey", validateBody(updateSchemaBody), async (req, res, next) => {
  try {
    const featureKey = String(req.params["featureKey"]);
    const body = req.body as z.infer<typeof updateSchemaBody>;
    const existing = await getSchemaByKey(featureKey);
    if (!existing) throw new HttpError(404, "NOT_FOUND", "Feature schema not found.");
    if (body.definition) {
      const issues = definitionIssues(body.definition as FeatureDefinition);
      if (Object.keys(issues).length > 0) {
        throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", issues);
      }
    }
    const schema = await updateSchema(existing.id, {
      name: body.name,
      description: body.description,
      version: body.version,
      definition: body.definition as FeatureDefinition | undefined,
      isActive: body.isActive
    });
    await audit(
      {
        actorUserId: req.auth!.userId,
        actorLabel: req.auth!.email,
        action: "feature_schema.updated",
        entityType: "feature_schema",
        entityId: existing.id,
        before: { name: existing.name, version: existing.version, isActive: existing.isActive },
        after: { name: schema?.name, version: schema?.version, isActive: schema?.isActive },
        ip: clientIp(req)
      },
      (err) => logger.error({ err }, "Audit write failed for feature schema update")
    );
    res.json({ schema });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// DELETE /api/feature-schemas/:featureKey — 405: deactivate instead
featureSchemasRouter.delete("/:featureKey", (_req, res) => {
  res.status(405).json({
    error: {
      code: "METHOD_NOT_ALLOWED",
      message: "Schemas cannot be deleted; deactivate the schema instead (PATCH isActive = false)."
    }
  });
});

// ---------------------------------------------------------------------------
// Value routes — any signed-in caller, owner-scoped to the caller
// ---------------------------------------------------------------------------

featureValuesRouter.use(requireAuth);

/** A value route for an unknown or deactivated schema is a 404. */
async function activeSchema(featureKey: string): Promise<FeatureSchema> {
  const schema = await getSchemaByKey(featureKey);
  if (!schema || !schema.isActive) throw new HttpError(404, "NOT_FOUND", "Feature not found.");
  return schema;
}

function callerId(req: { auth?: { userId: number } }): string {
  return String(req.auth!.userId);
}

function validationError(issues: Array<{ path: string; message: string }>): HttpError {
  const details: Record<string, string> = {};
  for (const issue of issues) details[issue.path] ??= issue.message;
  return new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", details);
}

const valueBody = z.object({
  data: z.unknown(),
  scopeKey: z.string().max(255).nullable().optional()
});

const valuePatchBody = z
  .object({
    data: z.unknown().optional(),
    scopeKey: z.string().max(255).nullable().optional(),
    isActive: z.boolean().optional()
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// GET /api/feature-values/:featureKey — the caller's live records
featureValuesRouter.get("/:featureKey", async (req, res, next) => {
  try {
    const schema = await activeSchema(String(req.params["featureKey"]));
    const scopeKey = typeof req.query["scopeKey"] === "string" ? req.query["scopeKey"] : undefined;
    const limitRaw = typeof req.query["limit"] === "string" ? Number(req.query["limit"]) : undefined;
    const limit = Number.isFinite(limitRaw) ? limitRaw : undefined;
    const values = await listFeatureValues(schema, callerId(req), { scopeKey, limit });
    res.json({ values });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// POST /api/feature-values/:featureKey — upsert one record (validated)
featureValuesRouter.post("/:featureKey", validateBody(valueBody), async (req, res, next) => {
  try {
    const schema = await activeSchema(String(req.params["featureKey"]));
    const body = req.body as z.infer<typeof valueBody>;
    const result = await upsertFeatureValue(schema, {
      ownerId: callerId(req),
      scopeKey: body.scopeKey ?? null,
      data: body.data
    });
    if (!result.ok) throw validationError(result.issues);
    res.status(201).json({ value: result.value });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// PATCH /api/feature-values/:featureKey/:id — update one of the caller's records
featureValuesRouter.patch("/:featureKey/:id", validateBody(valuePatchBody), async (req, res, next) => {
  try {
    const schema = await activeSchema(String(req.params["featureKey"]));
    const id = String(req.params["id"]);
    const body = req.body as z.infer<typeof valuePatchBody>;
    const existing = await getValue(id);
    if (!existing || existing.schemaId !== schema.id || existing.ownerId !== callerId(req)) {
      throw new HttpError(404, "NOT_FOUND", "Record not found.");
    }
    let data: Record<string, unknown> | undefined;
    if (body.data !== undefined) {
      const validated = validateFeatureData(schema.definition, body.data);
      if (!validated.ok) throw validationError(validated.issues);
      data = validated.data;
    }
    const value = await updateValue(id, {
      ...(data !== undefined ? { data } : {}),
      ...(body.scopeKey !== undefined ? { scopeKey: body.scopeKey } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {})
    });
    res.json({ value });
  } catch (err) {
    handleStorageError(err, next);
  }
});

// DELETE /api/feature-values/:featureKey/:id — delete one of the caller's records
featureValuesRouter.delete("/:featureKey/:id", async (req, res, next) => {
  try {
    const schema = await activeSchema(String(req.params["featureKey"]));
    const id = String(req.params["id"]);
    const existing = await getValue(id);
    if (!existing || existing.schemaId !== schema.id || existing.ownerId !== callerId(req)) {
      throw new HttpError(404, "NOT_FOUND", "Record not found.");
    }
    await deleteValue(id, callerId(req));
    res.status(204).end();
  } catch (err) {
    handleStorageError(err, next);
  }
});

// DELETE /api/feature-values/:featureKey — clear all of the caller's records
featureValuesRouter.delete("/:featureKey", async (req, res, next) => {
  try {
    const schema = await activeSchema(String(req.params["featureKey"]));
    const cleared = await clearFeatureValues(schema, callerId(req));
    res.json({ cleared });
  } catch (err) {
    handleStorageError(err, next);
  }
});
