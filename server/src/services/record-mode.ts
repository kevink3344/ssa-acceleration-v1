/**
 * Test records: submissions created for testing/demo are labelled
 * `record_mode = 'test'` and hidden from staff once the app is live. SSA
 * administrators can still see them; production rows are unlabelled (NULL or
 * 'production').
 *
 * The migration (026_submission_record_mode.sql) is applied by hand, so every
 * query here tolerates the column not existing yet: a missing column reads as
 * "no test records exist" instead of failing the page.
 */

/** The role that may see test records. */
export const TEST_RECORD_ROLE = "ssa_admin";

/** True when the caller is allowed to see test records. */
export function canSeeTestRecords(auth: { role: string }): boolean {
  return auth.role === TEST_RECORD_ROLE;
}

/**
 * SQL predicate that hides test records, or null when the caller may see them.
 * Real records are NULL or 'production'; only 'test' is hidden.
 */
export function recordModeFilter(auth: { role: string }, alias = "s"): string | null {
  if (canSeeTestRecords(auth)) return null;
  return `(${alias}.record_mode IS NULL OR ${alias}.record_mode = 'production')`;
}

/** True when a row is a test record. */
export function isTestRecord(row: { record_mode?: string | null }): boolean {
  return row.record_mode === "test";
}
