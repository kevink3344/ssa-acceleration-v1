import { ensureSchema, FeatureStorageNotReadyError, listValues } from "../db/feature-storage.js";
import { deleteValue } from "../db/feature-storage.js";
import type { FeatureSchema, FeatureSchemaInput, FeatureValue } from "./feature-schema.js";
import { upsertFeatureValue } from "./feature-values.js";

/**
 * Pinned submissions — a per-user list stored in the generic feature store
 * (feature_schemas + feature_values). Each user owns their own pins:
 *   owner_id  = the caller's user id
 *   recordKey = the submission id (uniqueBy), so pinning twice replaces
 *   at        = epoch ms, newest first
 */

export const PINNED_SUBMISSIONS_KEY = "pinned_submissions";

export const PINNED_SUBMISSIONS_DEFINITION: FeatureSchemaInput = {
  featureKey: PINNED_SUBMISSIONS_KEY,
  name: "Pinned submissions",
  description: "Per-user pinned submissions, most recently pinned first.",
  version: 1,
  definition: {
    uniqueBy: ["recordKey"],
    maxPerOwner: 100,
    fields: [
      { key: "recordKey", type: "string", required: true, max: 64 },
      { key: "publicId", type: "string", nullable: true, max: 64 },
      { key: "at", type: "integer", required: true, min: 0 }
    ]
  }
};

let schemaPromise: Promise<FeatureSchema> | null = null;

/** Ensures the pinned_submissions schema exists (cached after the first success). */
export async function ensurePinnedSchema(): Promise<FeatureSchema> {
  if (!schemaPromise) {
    schemaPromise = ensureSchema(PINNED_SUBMISSIONS_DEFINITION, "system").catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

export interface PinnedSubmission {
  submissionId: number;
  publicId: string | null;
  pinnedAt: string;
}

function toPinned(value: FeatureValue): PinnedSubmission | null {
  const id = Number(value.data["recordKey"]);
  if (!Number.isInteger(id) || id <= 0) return null;
  const at = Number(value.data["at"]);
  return {
    submissionId: id,
    publicId: typeof value.data["publicId"] === "string" ? value.data["publicId"] : null,
    pinnedAt: new Date(Number.isFinite(at) ? at : Date.parse(value.createdAt)).toISOString()
  };
}

/** The caller's pinned submissions, most recently pinned first. */
export async function listPinnedSubmissions(ownerId: string): Promise<PinnedSubmission[]> {
  try {
    const schema = await ensurePinnedSchema();
    const values = await listValues(schema.id, { ownerId });
    return values
      .map(toPinned)
      .filter((p): p is PinnedSubmission => p !== null)
      .sort((a, b) => Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt));
  } catch (err) {
    if (err instanceof FeatureStorageNotReadyError) return [];
    throw err;
  }
}

/** Pin a submission for the caller (idempotent — pinning twice replaces). */
export async function pinSubmission(
  ownerId: string,
  submissionId: number,
  publicId: string | null
): Promise<PinnedSubmission> {
  const schema = await ensurePinnedSchema();
  const result = await upsertFeatureValue(schema, {
    ownerId,
    data: { recordKey: String(submissionId), publicId, at: Date.now() }
  });
  if (!result.ok) throw new Error(`Could not pin submission: ${result.issues.map((i) => i.message).join(", ")}`);
  return toPinned(result.value) ?? { submissionId, publicId, pinnedAt: new Date().toISOString() };
}

/** Unpin a submission for the caller. Returns true when a pin was removed. */
export async function unpinSubmission(ownerId: string, submissionId: number): Promise<boolean> {
  const schema = await ensurePinnedSchema();
  const values = await listValues(schema.id, { ownerId });
  const match = values.find((v) => String(v.data["recordKey"]) === String(submissionId));
  if (!match) return false;
  return deleteValue(match.id, ownerId);
}
