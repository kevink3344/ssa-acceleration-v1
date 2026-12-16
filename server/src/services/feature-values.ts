import {
  clearValues,
  createValue,
  deleteValue,
  listValues,
  updateValue,
  type FeatureStorageNotReadyError
} from "../db/feature-storage.js";
import {
  featureRecordKey,
  validateFeatureData,
  type FeatureSchema,
  type FeatureValidationIssue,
  type FeatureValue
} from "./feature-schema.js";

export type UpsertResult =
  | { ok: true; value: FeatureValue }
  | { ok: false; error: "FEATURE_VALIDATION_ERROR"; issues: FeatureValidationIssue[] }
  | { ok: false; error: "FEATURE_RECORD_KEY_MISSING"; issues: FeatureValidationIssue[] };

function recordKeyOf(schema: FeatureSchema, value: FeatureValue): string | null {
  return featureRecordKey(schema.definition, value.data);
}

/**
 * Validate → upsert → prune.
 *
 * 1. Validate `data` against the descriptor; list every problem on failure.
 * 2. Compute the record key from `uniqueBy`. If a uniqueBy field is missing
 *    after validation, refuse — inserting would create a duplicate no later
 *    write could replace.
 * 3. Find the existing row with the same record key among the owner's rows,
 *    including inactive ones (an inactive row is still that record, so a later
 *    write revives it). The match is in JavaScript because the key lives
 *    inside data_json.
 * 4. Update that row, or create a new one.
 * 5. If the schema has `maxPerOwner`, hard-delete the owner's rows past the
 *    cap (newest first are kept).
 */
export async function upsertFeatureValue(
  schema: FeatureSchema,
  input: { ownerId: string | null; scopeKey?: string | null; data: unknown }
): Promise<UpsertResult> {
  const validated = validateFeatureData(schema.definition, input.data);
  if (!validated.ok) {
    return { ok: false, error: "FEATURE_VALIDATION_ERROR", issues: validated.issues };
  }
  const data = validated.data;

  const hasUniqueBy = Boolean(schema.definition.uniqueBy && schema.definition.uniqueBy.length > 0);
  const recordKey = hasUniqueBy ? featureRecordKey(schema.definition, data) : null;
  if (hasUniqueBy && recordKey === null) {
    const missing = (schema.definition.uniqueBy ?? []).filter(
      (key) => data[key] === undefined || data[key] === null
    );
    return {
      ok: false,
      error: "FEATURE_RECORD_KEY_MISSING",
      issues: missing.map((key) => ({ path: key, message: "This field is required to identify the record." }))
    };
  }

  const ownerRows = await listValues(schema.id, {
    ownerId: input.ownerId,
    includeInactive: true
  });

  let value: FeatureValue;
  if (recordKey !== null) {
    const existing = ownerRows.find((row) => recordKeyOf(schema, row) === recordKey);
    if (existing) {
      const updated = await updateValue(existing.id, {
        data,
        ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
        isActive: true
      });
      value = updated ?? existing;
    } else {
      value = await createValue({
        schemaId: schema.id,
        ownerId: input.ownerId,
        scopeKey: input.scopeKey ?? null,
        data
      });
    }
  } else {
    value = await createValue({
      schemaId: schema.id,
      ownerId: input.ownerId,
      scopeKey: input.scopeKey ?? null,
      data
    });
  }

  const cap = schema.definition.maxPerOwner;
  if (cap !== undefined) {
    const live = await listValues(schema.id, { ownerId: input.ownerId });
    for (const row of live.slice(cap)) {
      await deleteValue(row.id, input.ownerId);
    }
  }

  return { ok: true, value };
}

/** The owner's live rows, newest first. */
export async function listFeatureValues(
  schema: FeatureSchema,
  ownerId: string | null,
  options: { scopeKey?: string | null; limit?: number } = {}
): Promise<FeatureValue[]> {
  return listValues(schema.id, {
    ownerId,
    ...(options.scopeKey !== undefined ? { scopeKey: options.scopeKey } : {}),
    ...(options.limit !== undefined ? { limit: options.limit } : {})
  });
}

/** Clear all of the owner's records for a feature. */
export async function clearFeatureValues(schema: FeatureSchema, ownerId: string): Promise<number> {
  return clearValues(schema.id, ownerId);
}

export type { FeatureStorageNotReadyError };
