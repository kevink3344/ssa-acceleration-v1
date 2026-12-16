import { z } from "zod";

/**
 * Feature storage descriptor — deliberately small, not full JSON Schema: just
 * enough to build a validator and a default value.
 *
 * Ported from the HR Reporting feature-storage guide (docs/plans/feature-storage.md).
 */

export type FeatureFieldType = "string" | "integer" | "number" | "boolean" | "json" | "enum" | "datetime";

export interface FeatureField {
  key: string;
  type: FeatureFieldType;
  required?: boolean;
  nullable?: boolean;
  default?: unknown;
  min?: number;
  max?: number;
  pattern?: string;
  values?: string[];
}

export interface FeatureDefinition {
  fields: FeatureField[];
  /** Fields forming a record's identity. Omit for an append-only log. */
  uniqueBy?: string[];
  /** Cap on live records per owner across the whole feature. */
  maxPerOwner?: number;
  /** Documentation/UI label for what scope_key holds. */
  scope?: { key: string; label: string };
}

export interface FeatureSchemaInput {
  featureKey: string;
  name: string;
  description?: string | null;
  version?: number;
  definition: FeatureDefinition;
}

export interface FeatureSchema {
  id: string;
  featureKey: string;
  name: string;
  description: string | null;
  version: number;
  definition: FeatureDefinition;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureSchemaUpdate {
  name?: string;
  description?: string | null;
  version?: number;
  definition?: FeatureDefinition;
  isActive?: boolean;
}

export interface FeatureValue {
  id: string;
  schemaId: string;
  ownerId: string | null;
  scopeKey: string | null;
  data: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureValueQuery {
  ownerId?: string | null;
  scopeKey?: string | null;
  includeInactive?: boolean;
  limit?: number;
}

export interface FeatureValueInput {
  schemaId: string;
  ownerId?: string | null;
  scopeKey?: string | null;
  data: Record<string, unknown>;
}

export interface FeatureValueUpdate {
  scopeKey?: string | null;
  data?: Record<string, unknown>;
  isActive?: boolean;
}

export interface FeatureValidationIssue {
  path: string;
  message: string;
}

export interface FeatureValidationResult {
  ok: boolean;
  data: Record<string, unknown>;
  issues: FeatureValidationIssue[];
}

const FIELD_TYPES: readonly FeatureFieldType[] = [
  "string",
  "integer",
  "number",
  "boolean",
  "json",
  "enum",
  "datetime"
];

const DATETIME_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

/** A corrupt descriptor degrades to `{ fields: [] }` rather than throwing. */
export function parseFeatureDefinition(raw: unknown): FeatureDefinition {
  if (!raw || typeof raw !== "object") return { fields: [] };
  const value = raw as Record<string, unknown>;
  const fields = Array.isArray(value["fields"])
    ? (value["fields"] as unknown[]).filter(
        (f): f is FeatureField =>
          Boolean(f) && typeof f === "object" && typeof (f as FeatureField).key === "string"
      )
    : [];
  const definition: FeatureDefinition = { fields };
  if (Array.isArray(value["uniqueBy"])) {
    definition.uniqueBy = (value["uniqueBy"] as unknown[]).filter((v): v is string => typeof v === "string");
  }
  if (typeof value["maxPerOwner"] === "number" && Number.isFinite(value["maxPerOwner"])) {
    definition.maxPerOwner = value["maxPerOwner"];
  }
  if (value["scope"] && typeof value["scope"] === "object") {
    const scope = value["scope"] as Record<string, unknown>;
    if (typeof scope["key"] === "string" && typeof scope["label"] === "string") {
      definition.scope = { key: scope["key"], label: scope["label"] };
    }
  }
  return definition;
}

/** Validates a descriptor at registration time. */
export function validateFeatureDefinition(definition: FeatureDefinition): FeatureValidationIssue[] {
  const issues: FeatureValidationIssue[] = [];
  if (!Array.isArray(definition.fields) || definition.fields.length === 0) {
    issues.push({ path: "fields", message: "At least one field is required." });
    return issues;
  }
  const keys = new Set<string>();
  definition.fields.forEach((field, index) => {
    const path = `fields.${index}`;
    if (!field.key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(field.key)) {
      issues.push({ path: `${path}.key`, message: "Field key must be a valid identifier." });
    }
    if (keys.has(field.key)) {
      issues.push({ path: `${path}.key`, message: `Duplicate field key "${field.key}".` });
    }
    keys.add(field.key);
    if (!FIELD_TYPES.includes(field.type)) {
      issues.push({ path: `${path}.type`, message: `Unknown field type "${String(field.type)}".` });
    }
    if (field.type === "enum" && (!Array.isArray(field.values) || field.values.length === 0)) {
      issues.push({ path: `${path}.values`, message: "Enum fields need a non-empty values list." });
    }
  });
  if (definition.uniqueBy) {
    for (const key of definition.uniqueBy) {
      if (!keys.has(key)) {
        issues.push({ path: "uniqueBy", message: `uniqueBy references unknown field "${key}".` });
      }
    }
  }
  if (definition.maxPerOwner !== undefined && (!Number.isInteger(definition.maxPerOwner) || definition.maxPerOwner < 1)) {
    issues.push({ path: "maxPerOwner", message: "maxPerOwner must be a positive integer." });
  }
  return issues;
}

function fieldSchema(field: FeatureField): z.ZodTypeAny {
  switch (field.type) {
    case "string": {
      let s = z.string();
      if (field.min !== undefined) s = s.min(field.min);
      if (field.max !== undefined) s = s.max(field.max);
      if (field.pattern) s = s.regex(new RegExp(field.pattern));
      return s;
    }
    case "integer": {
      let n = z.number().int();
      if (field.min !== undefined) n = n.min(field.min);
      if (field.max !== undefined) n = n.max(field.max);
      return n;
    }
    case "number": {
      let n = z.number();
      if (field.min !== undefined) n = n.min(field.min);
      if (field.max !== undefined) n = n.max(field.max);
      return n;
    }
    case "boolean":
      return z.boolean();
    case "json":
      return z.union([z.array(z.unknown()), z.record(z.unknown())]);
    case "enum":
      return z.enum((field.values ?? []) as [string, ...string[]]);
    case "datetime":
      return z.string().regex(DATETIME_RE, "Enter a date (YYYY-MM-DD) or datetime (YYYY-MM-DD HH:MM).");
    default:
      return z.unknown();
  }
}

/**
 * Validates a payload against a descriptor. Unknown keys are stripped, so a
 * record written before a field was dropped still validates. A default makes
 * the field optional on input.
 */
export function validateFeatureData(definition: FeatureDefinition, input: unknown): FeatureValidationResult {
  const source = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of definition.fields) {
    let schema = fieldSchema(field);
    if (field.nullable) schema = schema.nullable();
    if (field.default !== undefined && !field.required) schema = schema.optional();
    if (!field.required && field.default === undefined) schema = schema.optional();
    shape[field.key] = schema;
  }
  const parsed = z.object(shape).safeParse(source);
  if (!parsed.success) {
    const issues: FeatureValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: issue.path.join(".") || "(root)",
      message: issue.message
    }));
    return { ok: false, data: {}, issues };
  }
  const data: Record<string, unknown> = { ...parsed.data };
  for (const field of definition.fields) {
    if (data[field.key] === undefined && field.default !== undefined) data[field.key] = field.default;
  }
  return { ok: true, data, issues: [] };
}

/**
 * Joins the `uniqueBy` fields with a control character so two records cannot
 * collide by accident. Returns null when a uniqueBy field is missing.
 */
export function featureRecordKey(definition: FeatureDefinition, data: Record<string, unknown>): string | null {
  if (!definition.uniqueBy || definition.uniqueBy.length === 0) return null;
  const parts: string[] = [];
  for (const key of definition.uniqueBy) {
    const value = data[key];
    if (value === undefined || value === null) return null;
    parts.push(String(value));
  }
  return parts.join("\u001f");
}

/** A corrupt payload degrades to `{}` — one bad row cannot take down a list. */
export function parseFeatureData(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}
