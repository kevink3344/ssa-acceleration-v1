/**
 * "Reviewed" acknowledgment for flagged submissions.
 *
 * A record is flagged when it is outside its submission window, has no matched
 * school, or is a duplicate. Marking it reviewed does not change any of those
 * derived states — it only records that someone looked at it, so the record
 * stops counting toward "Needs Review".
 *
 * The migration (019_submission_reviewed.sql) is applied by hand, so every
 * query here tolerates the columns not existing yet: a missing reviewed_at
 * reads as "not reviewed" instead of failing the page.
 */

/** SQL predicate for the derived flag itself (outside window or unmatched school). */
export const FLAGGED_SQL = "(window_status = 'outside' OR school_id IS NULL)";

/** SQL predicate for a flagged record nobody has acknowledged yet. */
export const UNREVIEWED_FLAGGED_SQL = `(${FLAGGED_SQL} AND reviewed_at IS NULL)`;

/** SQL predicate for a flagged record that has been acknowledged. */
export const REVIEWED_FLAGGED_SQL = `(${FLAGGED_SQL} AND reviewed_at IS NOT NULL)`;

/** The flag reasons a review acknowledgment is tied to; a change clears it. */
export interface FlagState {
  windowStatus: string;
  schoolId: number | null;
  isDuplicate: boolean;
}

export function sameFlagState(a: FlagState, b: FlagState): boolean {
  return a.windowStatus === b.windowStatus && a.schoolId === b.schoolId && a.isDuplicate === b.isDuplicate;
}

/**
 * True when an edit changed the reason a record is flagged (window status,
 * school match, or duplicate flag). The caller clears reviewed_at so an old
 * acknowledgment does not carry over to a different state.
 */
export function flagReasonChanged(before: FlagState, after: FlagState): boolean {
  return !sameFlagState(before, after);
}

/** True when a row's reviewed_at column is present and non-null. */
export function isReviewed(row: { reviewed_at?: Date | null }): boolean {
  return row.reviewed_at !== undefined && row.reviewed_at !== null;
}

/** True when a row is flagged and has not been acknowledged. */
export function needsReview(row: { window_status: string; school_id: number | null; reviewed_at?: Date | null }): boolean {
  return (row.window_status === "outside" || row.school_id === null) && !isReviewed(row);
}

/** SQL Server error numbers for "column does not exist". */
const MISSING_COLUMN_NUMBERS = new Set([207]);

export function isMissingColumnError(err: unknown): boolean {
  const number = (err as { number?: number } | null)?.number;
  return number !== undefined && MISSING_COLUMN_NUMBERS.has(number);
}
