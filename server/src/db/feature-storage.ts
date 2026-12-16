import { randomUUID } from "node:crypto";
import { query } from "./pool.js";
import { logger } from "../config/logger.js";
import {
  parseFeatureData,
  parseFeatureDefinition,
  type FeatureDefinition,
  type FeatureSchema,
  type FeatureSchemaInput,
  type FeatureSchemaUpdate,
  type FeatureValue,
  type FeatureValueInput,
  type FeatureValueQuery,
  type FeatureValueUpdate
} from "../services/feature-schema.js";

/**
 * Feature storage repository (SQL Server). The two tables are created by
 * migration 017_feature_storage.sql; a missing table degrades to empty reads
 * and a FeatureStorageNotReady error on writes.
 */

export const FEATURE_STORAGE_NOT_READY = "FEATURE_STORAGE_NOT_READY";

export class FeatureStorageNotReadyError extends Error {
  readonly code = FEATURE_STORAGE_NOT_READY;
  constructor() {
    super("Feature storage is not ready (the tables have not been created yet).");
  }
}

function isMissingTableError(err: unknown): boolean {
  const number = (err as { number?: number } | null)?.number;
  // 208: invalid object name; 207: invalid column name (a partial migration).
  return number === 208 || number === 207;
}

function iso(value: Date | null | undefined): string {
  return value ? value.toISOString() : "";
}

interface SchemaRow {
  id: string;
  feature_key: string;
  name: string;
  description: string | null;
  version: number;
  schema_json: string;
  is_active: boolean;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ValueRow {
  id: string;
  schema_id: string;
  owner_id: string | null;
  scope_key: string | null;
  data_json: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function toSchema(row: SchemaRow): FeatureSchema {
  let definition: FeatureDefinition;
  try {
    definition = parseFeatureDefinition(JSON.parse(row.schema_json));
  } catch (err) {
    logger.warn({ err, schemaId: row.id }, "Corrupt feature schema descriptor; degrading to empty fields");
    definition = { fields: [] };
  }
  return {
    id: row.id,
    featureKey: row.feature_key,
    name: row.name,
    description: row.description,
    version: row.version,
    definition,
    isActive: row.is_active,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function toValue(row: ValueRow): FeatureValue {
  return {
    id: row.id,
    schemaId: row.schema_id,
    ownerId: row.owner_id,
    scopeKey: row.scope_key,
    data: parseFeatureData(row.data_json),
    isActive: row.is_active,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

const SELECT_SCHEMA = `
  SELECT id, feature_key, name, description, version, schema_json, is_active, created_by, created_at, updated_at
  FROM dbo.feature_schemas
`;

const SELECT_VALUE = `
  SELECT id, schema_id, owner_id, scope_key, data_json, is_active, created_at, updated_at
  FROM dbo.feature_values
`;

/** True when the feature storage tables exist. */
export async function featureStorageReady(): Promise<boolean> {
  try {
    await query(`SELECT TOP 1 1 AS ok FROM dbo.feature_schemas`);
    return true;
  } catch (err) {
    if (isMissingTableError(err)) return false;
    throw err;
  }
}

export async function listSchemas(): Promise<FeatureSchema[]> {
  try {
    const rows = await query<SchemaRow>(`${SELECT_SCHEMA} ORDER BY feature_key ASC`);
    return rows.recordset.map(toSchema);
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

export async function getSchemaByKey(featureKey: string): Promise<FeatureSchema | null> {
  try {
    const rows = await query<SchemaRow>(`${SELECT_SCHEMA} WHERE feature_key = @key`, { key: featureKey });
    const row = rows.recordset[0];
    return row ? toSchema(row) : null;
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}

export async function createSchema(input: FeatureSchemaInput, createdBy?: string | null): Promise<FeatureSchema> {
  const id = randomUUID();
  const version = input.version ?? 1;
  try {
    const rows = await query<SchemaRow>(
      `SET NOCOUNT ON;
       DECLARE @out TABLE (id NVARCHAR(64));
       INSERT INTO dbo.feature_schemas (id, feature_key, name, description, version, schema_json, is_active, created_by)
       OUTPUT INSERTED.id INTO @out (id)
       VALUES (@id, @featureKey, @name, @description, @version, @schemaJson, 1, @createdBy);
       ${SELECT_SCHEMA} WHERE id = @id;`,
      {
        id,
        featureKey: input.featureKey,
        name: input.name,
        description: input.description ?? null,
        version,
        schemaJson: JSON.stringify(input.definition),
        createdBy: createdBy ?? null
      }
    );
    return toSchema(rows.recordset[0]!);
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}

/**
 * Idempotent: inserts a missing schema, updates a stale one in place, and
 * writes nothing when the stored definition already matches.
 */
export async function ensureSchema(input: FeatureSchemaInput, createdBy?: string | null): Promise<FeatureSchema> {
  const existing = await getSchemaByKey(input.featureKey);
  if (!existing) return createSchema(input, createdBy);

  const sameDefinition = JSON.stringify(existing.definition) === JSON.stringify(input.definition);
  const sameName = existing.name === input.name;
  const sameDescription = (existing.description ?? null) === (input.description ?? null);
  const sameVersion = existing.version === (input.version ?? 1);
  if (sameDefinition && sameName && sameDescription && sameVersion) return existing;

  const updated = await updateSchema(existing.id, {
    name: input.name,
    description: input.description ?? null,
    version: input.version ?? 1,
    definition: input.definition
  });
  return updated ?? existing;
}

export async function updateSchema(id: string, patch: FeatureSchemaUpdate): Promise<FeatureSchema | null> {
  const sets: string[] = [];
  const params: Record<string, string | number | null> = { id };
  if (patch.name !== undefined) {
    sets.push("name = @name");
    params["name"] = patch.name;
  }
  if (patch.description !== undefined) {
    sets.push("description = @description");
    params["description"] = patch.description;
  }
  if (patch.version !== undefined) {
    sets.push("version = @version");
    params["version"] = patch.version;
  }
  if (patch.definition !== undefined) {
    sets.push("schema_json = @schemaJson");
    params["schemaJson"] = JSON.stringify(patch.definition);
  }
  if (patch.isActive !== undefined) {
    sets.push("is_active = @isActive");
    params["isActive"] = patch.isActive ? 1 : 0;
  }
  if (sets.length === 0) return getSchemaById(id);
  sets.push("updated_at = SYSUTCDATETIME()");
  try {
    await query(`UPDATE dbo.feature_schemas SET ${sets.join(", ")} WHERE id = @id`, params);
    return getSchemaById(id);
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}

async function getSchemaById(id: string): Promise<FeatureSchema | null> {
  const rows = await query<SchemaRow>(`${SELECT_SCHEMA} WHERE id = @id`, { id });
  const row = rows.recordset[0];
  return row ? toSchema(row) : null;
}

export async function listValues(schemaId: string, options: FeatureValueQuery = {}): Promise<FeatureValue[]> {
  const where: string[] = ["schema_id = @schemaId"];
  const params: Record<string, string | number | null> = { schemaId };
  if (options.ownerId !== undefined) {
    if (options.ownerId === null) {
      where.push("owner_id IS NULL");
    } else {
      where.push("owner_id = @ownerId");
      params["ownerId"] = options.ownerId;
    }
  }
  if (options.scopeKey !== undefined) {
    if (options.scopeKey === null) {
      where.push("scope_key IS NULL");
    } else {
      where.push("scope_key = @scopeKey");
      params["scopeKey"] = options.scopeKey;
    }
  }
  if (!options.includeInactive) where.push("is_active = 1");
  const limit = options.limit !== undefined ? Math.max(1, Math.min(options.limit, 1000)) : undefined;
  const top = limit !== undefined ? `TOP (@limit) ` : "";
  if (limit !== undefined) params["limit"] = limit;
  try {
    const rows = await query<ValueRow>(
      `SELECT ${top}id, schema_id, owner_id, scope_key, data_json, is_active, created_at, updated_at
       FROM dbo.feature_values WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, id DESC`,
      params
    );
    return rows.recordset.map(toValue);
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

export async function getValue(id: string): Promise<FeatureValue | null> {
  try {
    const rows = await query<ValueRow>(`${SELECT_VALUE} WHERE id = @id`, { id });
    const row = rows.recordset[0];
    return row ? toValue(row) : null;
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}

export async function createValue(input: FeatureValueInput): Promise<FeatureValue> {
  const id = randomUUID();
  try {
    const rows = await query<ValueRow>(
      `SET NOCOUNT ON;
       DECLARE @out TABLE (id NVARCHAR(64));
       INSERT INTO dbo.feature_values (id, schema_id, owner_id, scope_key, data_json, is_active)
       OUTPUT INSERTED.id INTO @out (id)
       VALUES (@id, @schemaId, @ownerId, @scopeKey, @dataJson, 1);
       ${SELECT_VALUE} WHERE id = @id;`,
      {
        id,
        schemaId: input.schemaId,
        ownerId: input.ownerId ?? null,
        scopeKey: input.scopeKey ?? null,
        dataJson: JSON.stringify(input.data)
      }
    );
    return toValue(rows.recordset[0]!);
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}

export async function updateValue(id: string, patch: FeatureValueUpdate): Promise<FeatureValue | null> {
  const sets: string[] = [];
  const params: Record<string, string | number | null> = { id };
  if (patch.scopeKey !== undefined) {
    sets.push("scope_key = @scopeKey");
    params["scopeKey"] = patch.scopeKey;
  }
  if (patch.data !== undefined) {
    sets.push("data_json = @dataJson");
    params["dataJson"] = JSON.stringify(patch.data);
  }
  if (patch.isActive !== undefined) {
    sets.push("is_active = @isActive");
    params["isActive"] = patch.isActive ? 1 : 0;
  }
  if (sets.length === 0) return getValue(id);
  sets.push("updated_at = SYSUTCDATETIME()");
  try {
    await query(`UPDATE dbo.feature_values SET ${sets.join(", ")} WHERE id = @id`, params);
    return getValue(id);
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}

/**
 * Deletes a value. When `ownerId` is given the ownership test is in the WHERE
 * clause, so another user's row is never even read.
 */
export async function deleteValue(id: string, ownerId?: string | null): Promise<boolean> {
  const where = ["id = @id"];
  const params: Record<string, string | null> = { id };
  if (ownerId !== undefined) {
    if (ownerId === null) {
      where.push("owner_id IS NULL");
    } else {
      where.push("owner_id = @ownerId");
      params["ownerId"] = ownerId;
    }
  }
  try {
    const result = await query<{ id: string }>(
      `DELETE FROM dbo.feature_values OUTPUT DELETED.id WHERE ${where.join(" AND ")}`,
      params
    );
    return result.recordset.length > 0;
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}

export async function clearValues(schemaId: string, ownerId: string): Promise<number> {
  try {
    const result = await query<{ id: string }>(
      `DELETE FROM dbo.feature_values OUTPUT DELETED.id WHERE schema_id = @schemaId AND owner_id = @ownerId`,
      { schemaId, ownerId }
    );
    return result.recordset.length;
  } catch (err) {
    if (isMissingTableError(err)) throw new FeatureStorageNotReadyError();
    throw err;
  }
}
