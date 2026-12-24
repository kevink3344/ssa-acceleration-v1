import { ensureSchema, FeatureStorageNotReadyError, listValues } from "../db/feature-storage.js";
import { deleteValue } from "../db/feature-storage.js";
import { query } from "../db/pool.js";
import { isMissingColumnError } from "./submission-review.js";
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
  studentName: string;
  schoolName: string;
  pinnedAt: string;
}

function toPinned(value: FeatureValue): PinnedSubmission | null {
  const id = Number(value.data["recordKey"]);
  if (!Number.isInteger(id) || id <= 0) return null;
  const at = Number(value.data["at"]);
  return {
    submissionId: id,
    publicId: typeof value.data["publicId"] === "string" ? value.data["publicId"] : null,
    studentName: "",
    schoolName: "",
    pinnedAt: new Date(Number.isFinite(at) ? at : Date.parse(value.createdAt)).toISOString()
  };
}

interface SubmissionDisplayRow {
  id: number;
  public_id: string;
  student_first_name: string;
  student_last_name: string;
  school_name: string | null;
  school_name_raw: string;
}

/** The caller's pinned submissions, most recently pinned first, with the
 *  student name and school resolved from the live submission row. */
export async function listPinnedSubmissions(ownerId: string): Promise<PinnedSubmission[]> {
  try {
    const schema = await ensurePinnedSchema();
    const values = await listValues(schema.id, { ownerId });
    const pins = values
      .map(toPinned)
      .filter((p): p is PinnedSubmission => p !== null)
      .sort((a, b) => Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt));
    if (pins.length === 0) return pins;

    const ids = pins.map((p) => p.submissionId);
    const params: Record<string, number> = {};
    const placeholders = ids.map((id, i) => {
      const key = `id${i}`;
      params[key] = id;
      return `@${key}`;
    });
    const select = (withMode: boolean) =>
      `SELECT s.id, s.public_id, s.student_first_name, s.student_last_name, sc.name AS school_name, s.school_name_raw
       FROM dbo.submissions s LEFT JOIN dbo.schools sc ON sc.id = s.school_id
       WHERE s.id IN (${placeholders.join(", ")}) AND s.deleted_at IS NULL${
         withMode ? " AND (s.record_mode IS NULL OR s.record_mode = 'production')" : ""
       }`;
    let rows: { recordset: SubmissionDisplayRow[] };
    try {
      rows = await query<SubmissionDisplayRow>(select(true), params);
    } catch (err) {
      // record_mode (026) may not exist yet: fall back to the old query.
      if (!isMissingColumnError(err)) throw err;
      rows = await query<SubmissionDisplayRow>(select(false), params);
    }
    const byId = new Map(rows.recordset.map((r) => [r.id, r]));
    return pins
      .filter((p) => byId.has(p.submissionId))
      .map((p) => {
        const row = byId.get(p.submissionId)!;
        return {
          ...p,
          publicId: row.public_id,
          studentName: `${row.student_last_name}, ${row.student_first_name}`,
          schoolName: row.school_name ?? row.school_name_raw
        };
      });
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
  return toPinned(result.value) ?? { submissionId, publicId, studentName: "", schoolName: "", pinnedAt: new Date().toISOString() };
}

/** Unpin a submission for the caller. Returns true when a pin was removed. */
export async function unpinSubmission(ownerId: string, submissionId: number): Promise<boolean> {
  const schema = await ensurePinnedSchema();
  const values = await listValues(schema.id, { ownerId });
  const match = values.find((v) => String(v.data["recordKey"]) === String(submissionId));
  if (!match) return false;
  return deleteValue(match.id, ownerId);
}
